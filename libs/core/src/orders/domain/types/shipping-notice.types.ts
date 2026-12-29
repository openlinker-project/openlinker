/**
 * Shipping notice (#4383)
 *
 * What each connection answered when OpenLinker told it an order shipped
 * (the `dispatched` lifecycle relay): the source channel and every shop copy.
 *
 * The record lives in `order_records.shippingNotice`, keyed by connection id.
 * It is DISPLAY state only: not a claim and not a retry gate. Retry stays
 * all-or-nothing on `fulfillment_works.dispatchRelayedAt`, so the per-
 * participant half of #861 is untouched. Read by the order detail and by the
 * pack bench, which maps the same record rather than keeping a second store.
 * One extra reader (#4465): a handover notice skips a channel this record shows
 * as already told at label time. A skip, never a claim - a missing or stale
 * entry only means that channel is told again, which is the old behaviour.
 *
 * Pure coercion beside its type (the `*.types.ts` pure-rule exception).
 *
 * @module libs/core/src/orders/domain/types
 */
import { OrderWritebackWarningValues, type OrderWritebackWarning } from './order-lifecycle-event.types';

/**
 * - `pending`     - the relay is writing to the connection now.
 * - `ok`          - the connection accepted "shipped".
 * - `rejected`    - the connection refused, or could not be reached.
 * - `retry`       - every participant failed transiently and the relay claim
 *                   was released, so the sweep will try again on its own.
 * - `unsupported` - the connection has no way to take a shipping notice.
 */
export const ShippingNoticeStateValues = ['pending', 'ok', 'rejected', 'retry', 'unsupported'] as const;
export type ShippingNoticeState = (typeof ShippingNoticeStateValues)[number];

/** Longest `detail` stored; the rest is cut so a verbose platform error cannot bloat the row. */
export const SHIPPING_NOTICE_DETAIL_MAX_LENGTH = 200;

export interface ShippingNoticeEntry {
  state: ShippingNoticeState;
  /** ISO instant of the last change to this entry. */
  at: string;
  /** Platform error text for `rejected`; shown to admins only. */
  detail?: string;
  /** `ok` only: what the channel still lacks (#4448); shown to every role. */
  warning?: OrderWritebackWarning;
  /**
   * `ok` only: the notice carried no tracking number (#4465), so a later
   * handover notice that has one tells this channel again.
   */
  withoutTracking?: true;
}

/** Keyed by connection id. */
export type ShippingNotice = Readonly<Record<string, ShippingNoticeEntry>>;

function isWarning(value: unknown): value is OrderWritebackWarning {
  return typeof value === 'string' && (OrderWritebackWarningValues as readonly string[]).includes(value);
}

function isState(value: unknown): value is ShippingNoticeState {
  return typeof value === 'string' && (ShippingNoticeStateValues as readonly string[]).includes(value);
}

export function truncateShippingNoticeDetail(detail: string): string {
  return detail.length > SHIPPING_NOTICE_DETAIL_MAX_LENGTH
    ? detail.slice(0, SHIPPING_NOTICE_DETAIL_MAX_LENGTH)
    : detail;
}

/**
 * Coerce the persisted jsonb column. An entry with an unknown state is dropped
 * rather than guessed at, so a value written by a newer build reads as "no record".
 */
export function readShippingNotice(raw: unknown): ShippingNotice {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, ShippingNoticeEntry> = {};
  for (const [connectionId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    if (!isState(v.state)) continue;
    out[connectionId] = {
      state: v.state,
      at: typeof v.at === 'string' ? v.at : new Date(0).toISOString(),
      ...(typeof v.detail === 'string' ? { detail: truncateShippingNoticeDetail(v.detail) } : {}),
      ...(isWarning(v.warning) ? { warning: v.warning } : {}),
      ...(v.withoutTracking === true ? { withoutTracking: true as const } : {}),
    };
  }
  return out;
}
