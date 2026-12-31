/**
 * Display Status SQL (#4661)
 *
 * The SQL twin of `display-status.domain-service.ts`: the KIND of an order and of
 * a shipment, for filters, counters and sorting. The reason is only needed on a
 * row, so it stays in TypeScript. `DISPLAY_STATUS_FIXTURES` proves both agree.
 *
 * Used by the orders and by the shipments repository. Both read the other
 * context's table by its raw name (ADR-036), never through its entity.
 *
 * Every expression needs {@link displayStatusParams} bound on the query.
 *
 * @module libs/core/src/orders/infrastructure/persistence/repositories
 */
import {
  OPEN_ORDER_CHANGE_STATUSES,
  OrderAmendmentRequestKindValues,
} from '../../../domain/types/order-change.types';
import { resolveOrderChangeOpenTtlMs } from '../../../domain/types/order-change-ttl.types';

const quoted = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ');

export const displayStatusParams = (
  now: Date
): { displayStatusNow: Date; openChangeTtlMs: number } => ({
  displayStatusNow: now,
  openChangeTtlMs: resolveOrderChangeOpenTtlMs(),
});

/** An open operator request that amends the order (#3540); older than the TTL it is not open. */
export const HAS_OPEN_AMENDMENT_SQL = `EXISTS (SELECT 1 FROM order_changes oc WHERE oc."internalOrderId" = rec."internalOrderId" AND oc."status" IN (${quoted(OPEN_ORDER_CHANGE_STATUSES)}) AND oc."kind" IN (${quoted(OrderAmendmentRequestKindValues)}) AND oc."requestedAt" > now() - (CAST(:openChangeTtlMs AS bigint) * interval '1 millisecond'))`;

/**
 * `deriveOrderRefundState(...) === 'full'`. Both sides are `numeric(12,2)`, so
 * they compare exactly; `assertRefundAmountPrecision` keeps out amounts finer
 * than the currency's minor unit.
 */
const IS_FULLY_REFUNDED_SQL = `(rec."totalAmount" IS NOT NULL
  AND COALESCE(rec."totalTaxTreatment", rec."taxTreatment") IS DISTINCT FROM 'exclusive'
  AND EXISTS (SELECT 1 FROM refund_records rr WHERE rr."internalOrderId" = rec."internalOrderId"
    HAVING SUM(rr."amount") > 0 AND SUM(rr."amount") >= rec."totalAmount"
      AND upper(btrim(MIN(rr."currency"))) = upper(btrim(rec."currency"))))`;

/**
 * `orderStop`, for the `order_records` row aliased `rec`. Every read of
 * `orderSnapshot` unpacks the whole document, so it is read once (`OFFSET 0`).
 */
const ORDER_STOP_SQL = `(SELECT CASE
  WHEN rec."cancelledAt" IS NOT NULL THEN 'cancelled'
  WHEN pay.status = 'refunded' OR ${IS_FULLY_REFUNDED_SQL} THEN 'refunded'
  WHEN rec."activeHoldReason" IS NOT NULL THEN 'held'
  WHEN pay.status = 'awaiting' THEN 'unpaid' END
  FROM (SELECT rec."orderSnapshot"->>'paymentStatus' AS status OFFSET 0) pay)`;

/**
 * `OrderRecord.deliverBy`. The writer stores only a full ISO instant or a bare
 * date (`normalizeDeliveryTime`), so the pattern guards rows it did not write.
 */
const DELIVER_BY_SQL = `(SELECT CASE
  WHEN due.at ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN (due.at || 'T23:59:59.999Z')::timestamptz
  WHEN due.at ~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' THEN due.at::timestamptz END
  FROM (SELECT rec."orderSnapshot"#>>'{deliveryTime,to}' AS at OFFSET 0) due)`;

/** `ParcelFacts.labelInDoubt`: no code, or one `deriveRetryabilityClass` calls transient. */
const labelInDoubtSql = (s: string): string =>
  `(${s}."providerCode" IS NULL OR ${s}."providerCode" ~ '^api\\.http-(429|[5-9][0-9]{2})$')`;

/**
 * `readParcelDisplayStatus(...).kind` of shipment `s`, given the order's stop
 * as `ctx.stop`. The deadline is read from `rec` only for a parcel on its way.
 */
const parcelKindSql = (s: string): string => {
  const moving = `${s}."status" IN ('dispatched', 'in-transit')`;
  const notLeft = `${s}."status" IN ('draft', 'generated', 'failed')`;
  const outboundStop = (value: string): string =>
    `(${s}."direction" = 'outbound' AND ctx.stop = '${value}')`;
  return `CASE
    WHEN ${s}."direction" = 'return' AND ${s}."status" NOT IN ('failed', 'cancelled') THEN
      CASE WHEN ${s}."status" = 'delivered' THEN 'done' WHEN ${moving} THEN 'sent' ELSE 'todo' END
    WHEN ${s}."providerCode" = 'tracking.returned' THEN CASE WHEN ${outboundStop('cancelled')} THEN 'off' ELSE 'bad' END
    WHEN ${moving} AND ${outboundStop('cancelled')} THEN 'off'
    WHEN ${moving} AND ${outboundStop('refunded')} THEN 'bad'
    WHEN ${s}."providerCode" = 'tracking.delivery-problem' THEN 'bad'
    WHEN ${moving} AND ${DELIVER_BY_SQL} < :displayStatusNow THEN 'bad'
    WHEN ${notLeft} AND (${outboundStop('cancelled')} OR ${s}."supersededAt" IS NOT NULL) THEN 'off'
    WHEN ${s}."status" = 'failed' AND ${labelInDoubtSql(s)} THEN 'bad'
    WHEN ${notLeft} AND ${s}."direction" = 'outbound' AND ctx.stop IS NOT NULL THEN 'hold'
    WHEN ${s}."status" IN ('draft', 'generated') THEN 'todo'
    WHEN ${moving} THEN 'sent'
    WHEN ${s}."status" = 'delivered' THEN 'done'
    WHEN ${s}."status" = 'failed' THEN 'bad'
    ELSE 'off' END`;
};

/**
 * The order's stop for shipment `s`, worked out once per shipment (`OFFSET 0`),
 * and not at all for a delivered one: most orders are, and their status needs none.
 */
const parcelStopSql = (s: string): string => `LATERAL (SELECT CASE
    WHEN ${s}."status" <> 'delivered' OR ${s}."providerCode" = 'tracking.returned' THEN ${ORDER_STOP_SQL} END AS stop OFFSET 0) ctx ON true`;

/** `BOX_PRECEDENCE` as an ordinal, so the worst box is a `MIN`. */
const BOX_ORDINAL = `array_position(ARRAY['bad', 'hold', 'todo', 'sent', 'done', 'off'], box.kind)`;

/** `readOrderParcel(...).display.kind`: NULL when the order has no outbound label. */
const ORDER_PARCEL_KIND_SQL = `(SELECT box.kind FROM (
    SELECT DISTINCT ON (CASE WHEN s."labelReason" = 'second-parcel' THEN s."id" ELSE '' END)
      ${parcelKindSql('s')} AS kind
    FROM shipments s LEFT JOIN ${parcelStopSql('s')}
    WHERE s."orderId" = rec."internalOrderId" AND s."direction" = 'outbound' AND s."supersededAt" IS NULL
      AND NOT (s."labelReason" IS NOT DISTINCT FROM 'second-parcel' AND EXISTS (
        SELECT 1 FROM shipments r WHERE r."orderId" = s."orderId" AND r."direction" = 'outbound'
          AND r."replacesShipmentId" = s."id" AND r."labelReason" = 'second-parcel' AND r."supersededAt" IS NULL))
    ORDER BY CASE WHEN s."labelReason" = 'second-parcel' THEN s."id" ELSE '' END,
      CASE WHEN s."status" = 'cancelled' THEN 2 WHEN s."status" IN ('delivered', 'failed') THEN 1 ELSE 0 END,
      s."createdAt" DESC, s."id" DESC
  ) box ORDER BY ${BOX_ORDINAL} LIMIT 1)`;

/**
 * `deriveOrderDisplayStatus(...).kind` for the row aliased `rec`. Total: never NULL.
 *
 * The `OFFSET 0` subquery makes Postgres work out the parcel once per row instead
 * of once per `WHEN`; the stop is only asked for a parcel that has not left.
 */
export const ORDER_DISPLAY_KIND_SQL = `CASE
  WHEN rec."cancelledAt" IS NOT NULL THEN 'off'
  WHEN rec."recordStatus" <> 'ready' THEN 'bad'
  ELSE (SELECT CASE
      WHEN p.kind = 'bad' THEN 'bad'
      WHEN rec."syncStatus" @> '[{"status":"failed"}]'::jsonb THEN 'bad'
      WHEN p.kind IN ('sent', 'done') THEN p.kind
      WHEN ${ORDER_STOP_SQL} IS NOT NULL OR rec."fulfillmentBlockReason" IS NOT NULL THEN 'hold'
      WHEN COALESCE(rec."fulfillmentState", 'not-shipped') = 'not-shipped' AND ${HAS_OPEN_AMENDMENT_SQL} THEN 'hold'
      ELSE 'todo' END
    FROM (SELECT ${ORDER_PARCEL_KIND_SQL} AS kind OFFSET 0) p)
  END`;

/** Worst first, for the `status` sort. `BOX_PRECEDENCE`, so an order sorts where its badge says. */
export const ORDER_DISPLAY_URGENCY_SQL = `array_position(ARRAY['bad', 'hold', 'todo', 'sent', 'done', 'off'], ${ORDER_DISPLAY_KIND_SQL})`;

/**
 * `readParcelDisplayStatus(...).kind` of the shipment row aliased `s` (quoted by
 * the caller). A shipment whose order OpenLinker never recorded has no stop and
 * no deadline.
 */
export const shipmentDisplayKindSql = (s: string): string => `(SELECT ${parcelKindSql(s)}
  FROM (SELECT 1) one LEFT JOIN order_records rec ON rec."internalOrderId" = ${s}."orderId"
    LEFT JOIN ${parcelStopSql(s)})`;
