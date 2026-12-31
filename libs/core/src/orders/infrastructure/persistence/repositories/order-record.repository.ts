/**
 * Order Record Repository
 *
 * Repository implementation for order record persistence operations.
 * Provides data access methods for finding and upserting order records,
 * with conversion between domain entities and ORM entities.
 *
 * @module libs/core/src/orders/infrastructure/persistence/repositories
 * @implements {OrderRecordRepositoryPort}
 */
import type { OrderActivity } from '../../../domain/types/order-activity.types';
import { readLineExpansion, type LineExpansion } from '@openlinker/core/products';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type {
  ObservedSourcePaymentMethod,
  PaymentMethodFillCandidate,
} from '../../../domain/types/observed-source-payment-method.types';
import type { DataSource, EntityManager, SelectQueryBuilder } from 'typeorm';
import {
  getMetadataArgsStorage,
  In,
  IsNull,
  LessThan,
  MoreThanOrEqual,
  Not,
  Repository,
} from 'typeorm';
import type { OrderSyncStatusJson, SyncAttemptJson } from '../entities/order-record.orm-entity';
import { OrderRecordOrmEntity } from '../entities/order-record.orm-entity';
import { OrderLineItemOrmEntity } from '../entities/order-line-item.orm-entity';
import type {
  HeldOrderRef,
  OrderRecordRepositoryPort,
  HeldOrdersFilter,
} from '../../../domain/ports/order-record-repository.port';
import type { OrderGiftReportReaderPort } from '../../../domain/ports/order-gift-report-reader.port';
import { OrderRecord } from '../../../domain/entities/order-record.entity';
import type { OrderLineItemDraft } from '../../../domain/order-analytics-projection';
import { carryForwardLineCosts } from '../../../domain/order-line-cost-snapshot';
import type { OrderSyncStatus, SyncAttempt } from '../../../domain/types/order-sync.types';
import {
  isOrderDeliveryRefusalReason,
  isOrderDeliveryUpdateOutcome,
  type OrderDeliveryUpdateReport,
} from '../../../domain/types/order-delivery-update.types';
import {
  isFulfillmentRoutingSkipReason,
  type FulfillmentRoutingSkipReason,
} from '../../../domain/types/fulfillment-routing-eligibility.types';
import { SYNC_ATTEMPTS_PER_DESTINATION_CAP } from '../../../domain/types/order-sync.types';
import { OrderRecordNotFoundException } from '../../../domain/exceptions/order-record-not-found.exception';
import type {
  OrderRecordFilters,
  OrderRecordPagination,
  PaginatedOrderRecords,
  OrderRecordStatus,
  OrderHealth,
  OrderHealthSummary,
  OrderHealthSummaryFilters,
  OrderRecordSort,
  OrderRecordSortDirection,
  FailedSyncValueSummary,
  OrderLifecyclePhaseSummary,
  SalesDocumentMatchedRuleWrite,
} from '../../../domain/types/order-record.types';
import { resolveOrderChangeOpenTtlMs } from '../../../domain/types/order-change-ttl.types';
import type { SlaState, OrderSlaSummary } from '../../../domain/types/order-sla.types';
import type { OrderLifecyclePhase } from '@openlinker/core/order-lifecycle';
import { isHoldReason, OrderLifecyclePhaseValues } from '@openlinker/core/order-lifecycle';
import { DUE_WITHIN_WINDOW_MS, SLA_AT_RISK_WINDOW_MS } from '../../../domain/types/order-sla.types';
import type { FulfillmentRollupState } from '../../../domain/types/order-fulfillment.types';
import {
  grossRevenueLineAmountSql,
  netSalesLineNetAmountSql,
  netSalesOrderNetEligibleSql,
} from '../../../domain/types/net-sales-tax-rate.types';
import {
  isFulfillmentBlockReason,
  PackingFlowFulfillmentWorkStatusValues,
  UnpackedFulfillmentWorkStatusValues,
  WaitingFulfillmentBlockReasonValues,
  type FulfillmentBlock,
  type FulfillmentBlockReason,
} from '@openlinker/core/fulfillment';
import type {
  DestinationRoutingBlock,
  DestinationRoutingBlockReason,
} from '../../../domain/types/destination-routing-block.types';
import {
  DestinationRoutingAttentionReasonValues,
  isDestinationRoutingBlockReason,
} from '../../../domain/types/destination-routing-block.types';
import type { SalesDocumentBlock } from '@openlinker/core/sales-documents';
import type { FxRestatementRemainingSummary } from '../../../domain/types/order-fx-restatement.types';
import type {
  BuyerDataAgeHistogramRows,
  BuyerDataRetentionCounts,
  BuyerDataRetentionSample,
  BuyerDataRetentionScope,
  ErasableOrderRow,
  PersonalDataErasure,
  PersonalDataErasureResult,
} from '../../../domain/types/buyer-data-retention.types';
import { buildBuyerPlaceholder } from '../../../domain/buyer-data-retention';
import type {
  OrderSearchTextReindexRow,
  OrderSearchTextRewrite,
} from '../../../domain/types/order-search-text-reindex.types';
import type {
  OrderBuyerDataRedaction,
  OrderBuyerDataRetentionCandidate,
} from '../../../domain/types/order-buyer-data-retention.types';
import {
  AuthorityAttentionCountedReasonValues,
  buildAuthorityAttentionPayload,
  buildAuthorityAttentionUpsertSql,
  readAuthorityAttentionEntries,
} from '@openlinker/core/fulfillment-authority';
import type {
  AuthorityAttentionOutcome,
  AuthorityAttentionProducer,
} from '@openlinker/core/fulfillment-authority';
import { getEnvBoolean } from '@openlinker/shared/config';
import { normaliseCountryColumn } from '../../../domain/types/buyer-note.types';
import { deriveOrderSearchText, normalizeOrderSearchText } from '../../../domain/order-search-text';
import {
  applyOrderEditsToSnapshot,
  readOrderEdits,
  type ApplyOrderEditInput,
} from '../../../domain/types/order-edits.types';
import {
  SalesDocumentAttentionReasonValues,
  SalesDocumentUncountedUnresolvedReasonValues,
  isSalesDocumentGateBlockReason,
  isSalesDocumentUnresolvedReason,
  isTaxRateEra,
  readSalesDocumentBlockParams,
} from '@openlinker/core/sales-documents';
import type { PriceTaxTreatment } from '../../../domain/types/order.types';
import { isPaymentMethod } from '../../../domain/types/payment-method.types';
import {
  readPaymentWriteback,
  type PaymentWritebackEntry,
} from '../../../domain/types/payment-writeback.types';
import {
  ParcelLinkStateValues,
  readShippingNotice,
  truncateShippingNoticeDetail,
  type ShippingNoticeEntry,
} from '../../../domain/types/shipping-notice.types';
import type { OrderFxIntent, OrderFxStamp } from '../../../domain/types/order-fx.types';
import type { StampedReportingCurrencyCount } from '../../../domain/types/order-fx-read.types';
import type { OrderAmendmentChange } from '../../../domain/order-amendment-diff';
import type { DeliveryCountryFact } from '../../../domain/types/delivery-country-facts.types';
import { toDeliveryCountryExample } from '../../../domain/delivery-country-example';
import type {
  SalesDocumentOrderCheckCursor,
  SalesDocumentOrderCheckFilters,
  SalesDocumentOrderCheckRow,
} from '../../../domain/types/sales-document-order-check.types';
import {
  HAS_SALES_DOCUMENT_SQL,
  SALES_DOCUMENT_PLACED_AT_KEY_SQL,
  SALES_DOCUMENT_PLACED_AT_SQL,
  SALES_DOCUMENT_ROUTING_COUNTRY_SQL,
  WAITING_FOR_SALES_DOCUMENT_SQL,
} from './sales-document-order-scope.sql';
import {
  displayStatusParams,
  HAS_OPEN_AMENDMENT_SQL,
  ORDER_DISPLAY_KIND_SQL,
  ORDER_DISPLAY_URGENCY_SQL,
} from './display-status.sql';
import {
  DisplayStatusKindValues,
  type DisplayStatusKind,
} from '../../../domain/types/display-status.types';
import type {
  DailyOrderAggregateRow,
  HourlyOrderAggregateRow,
  SalesAnalyticsFilters,
} from '../../../domain/types/order-sales-analytics.types';
import type {
  OrderPipelineSummary,
  OrderPipelineSummaryFilters,
} from '../../../domain/types/order-pipeline.types';
import type {
  CoverageDetectionPagination,
  PaginatedCurrencyMismatchOrders,
  NetExcludedOrderCandidateCursor,
  NetExcludedOrderCandidatePage,
  PaginatedProductMatchingErrorOrders,
  CoverageConnectionAggregateRow,
} from '../../../domain/types/coverage-detection.types';

/**
 * Default page size for {@link OrderRecordRepository.findNetExcludedOrderCandidatesPage}
 * (#2834) — bounds every individual SQL statement's row count instead of the
 * pre-#2834 single unbounded `getRawMany()`. Mirrors the scale already
 * documented on the port method (10-100 orders/day persona, per #1985's
 * ADR-039 note) — a window under this size costs exactly one round trip,
 * which is the overwhelmingly common case. Not env-configurable: this is a
 * request-scoped internal batch size, not an operator-tunable sweep cadence.
 */
const NET_EXCLUDED_CANDIDATE_PAGE_SIZE = 500;

/**
 * The order's age for buyer data retention (#4289): when the buyer placed it,
 * falling back to when OpenLinker first stored it for a source that reports no
 * placement instant.
 */
const BUYER_DATA_AGE_SQL = 'COALESCE(rec."placedAt", rec."createdAt")';

/**
 * Orders the retention rule must never act on (#4289): an open hold, an open
 * return, or a sales document still being issued. Hiding or erasing under any
 * of them would change what an operator is in the middle of working on.
 * Issued documents are NOT protective - erasing the order's personal data does
 * not touch an issued document, and a document-protected rule would exempt
 * nearly every order of an install that issues invoices.
 */
const BUYER_DATA_HOLD_SQL = `EXISTS (SELECT 1 FROM "order_holds" oh
          WHERE oh."internalOrderId" = rec."internalOrderId" AND oh."releasedAt" IS NULL)`;
const BUYER_DATA_OPEN_RETURN_SQL = `EXISTS (SELECT 1 FROM "returns" ret
             WHERE ret."internalOrderId" = rec."internalOrderId" AND ret."closedAt" IS NULL)`;
const BUYER_DATA_INVOICE_PENDING_SQL = `EXISTS (SELECT 1 FROM "invoice_records" ir
             WHERE ir."orderId" = rec."internalOrderId" AND ir."status" IN ('pending', 'issuing'))`;
const BUYER_DATA_PROTECTED_SQL = `(
  ${BUYER_DATA_HOLD_SQL}
  OR ${BUYER_DATA_OPEN_RETURN_SQL}
  OR ${BUYER_DATA_INVOICE_PENDING_SQL}
)`;

/** Orders at or past this many 30-day months share the last histogram bucket. */
const BUYER_DATA_HISTOGRAM_CAP_MONTHS = 120;

/** The placeholder source an order with no real source carries (`toSalesDocumentSourceConnectionId`). */
const SYSTEM_SOURCE_CONNECTION_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Empty defaults for the columns whose "unwritten" value is not `null`, keyed
 * by ORM property name. Consumed by `fromRawRow`'s derived reset; every other
 * column resets to `null`. Factories, not shared literals, so no two returned
 * entities can alias one array.
 */
const EMPTY_COLUMN_DEFAULTS: Record<string, (() => unknown) | undefined> = {
  syncStatus: () => [],
  syncAttempts: () => [],
  hasBuyerNote: () => false,
  unreadBuyerMessages: () => 0,
};

/**
 * Every mapped column of `order_records`, by ORM property name.
 *
 * Read from TypeORM's decorator metadata storage rather than from the injected
 * `Repository`'s `metadata`, so the derivation holds under a unit test's mocked
 * repository — a reset guarantee that only works when a DataSource happens to
 * be initialised is not a guarantee. The result is memoised: the decorators run
 * once at module load and the answer cannot change afterwards.
 */
let orderRecordColumnPropertiesCache: readonly string[] | null = null;

function orderRecordColumnProperties(): readonly string[] {
  if (orderRecordColumnPropertiesCache === null) {
    orderRecordColumnPropertiesCache = getMetadataArgsStorage()
      .filterColumns(OrderRecordOrmEntity)
      .map((column) => column.propertyName);
  }
  return orderRecordColumnPropertiesCache;
}

/** Rollup states that mean the order's parcels left (#3554, `order.shipped`). */
const SHIPPED_FULFILLMENT_STATES = ['dispatched', 'delivered'] as const;

/**
 * The retention anchor (#4178), text-identical to the partial index
 * `IDX_order_records_buyer_data_retention` so the planner can use it.
 */
/**
 * "This order's buyer data is already gone" as seen by the upsert's own
 * `ON CONFLICT` clauses: erased by a retention rule or an erasure (#4289), or
 * redacted by the source's retention period (#4178). The redaction now sets
 * `personalDataErasedAt` too, so the second arm only covers orders redacted
 * before it did; one definition keeps the clauses from drifting apart.
 */
const BUYER_DATA_GONE_SQL = `("order_records"."personalDataErasedAt" IS NOT NULL OR "order_records"."buyerDataRedactedAt" IS NOT NULL)`;

const BUYER_DATA_RETENTION_ANCHOR_SQL = `COALESCE(rec."dispatchByAt", rec."placedAt", rec."createdAt" AT TIME ZONE 'UTC')`;

@Injectable()
export class OrderRecordRepository implements OrderRecordRepositoryPort, OrderGiftReportReaderPort {
  /** Orders of every account of a sales space, archived ones too. A read by table name (ADR-036). */
  private static readonly OF_SALES_SPACE_SQL = `rec."sourceConnectionId" IN (SELECT c."id" FROM "connections" c WHERE c."salesSpaceId" = :salesSpaceId)`;

  /**
   * The "currency mismatch" predicate (#2464/#2713/#2468 review) — a row
   * that either never got an FX stamp (`reportingCurrency IS NULL`) or was
   * stamped under a PREVIOUS reporting-currency era (ADR-040). Every reader
   * of this population — {@link findCurrencyMismatchOrders},
   * {@link findCurrencyMismatchOrdersByConnection},
   * {@link findCurrencyMismatchOrderRefsAfter}, and
   * {@link countRemainingCurrencyMismatch} — shares this ONE fragment so the
   * definition of "unconverted" can never silently diverge between them.
   */
  private static readonly CURRENCY_MISMATCH_FRAGMENT =
    '(rec."reportingCurrency" IS NULL OR rec."reportingCurrency" != :currentReportingCurrency)';

  constructor(
    @InjectRepository(OrderRecordOrmEntity)
    private readonly repository: Repository<OrderRecordOrmEntity>
  ) {}

  /**
   * DataSource from the injected repository's connection — the established
   * workaround for injecting DataSource in core library modules (mirrors
   * `SyncJobRepository.dataSource`), used so `upsertWithLineItems` can run
   * both writes in one transaction without a second NestJS-injected repository.
   */
  private get dataSource(): DataSource {
    return this.repository.manager.connection;
  }

  async countOrdersMatchingSearchSince(terms: readonly string[], since: Date): Promise<number> {
    const patterns = terms
      .map((term) => normalizeOrderSearchText(term))
      .filter((normalized) => normalized.length > 0)
      .map((normalized) => `%${OrderRecordRepository.escapeLikePattern(normalized)}%`);
    if (patterns.length === 0) return 0;
    const qb = this.repository
      .createQueryBuilder('rec')
      .where('rec."createdAt" >= :since', { since });
    qb.andWhere(
      `(${patterns.map((_, index) => `rec."searchText" LIKE :p${index} ESCAPE '\\'`).join(' OR ')})`,
      Object.fromEntries(patterns.map((pattern, index) => [`p${index}`, pattern]))
    );
    return qb.getCount();
  }

  async findById(internalOrderId: string): Promise<OrderRecord | null> {
    const entity = await this.repository.findOne({
      where: { internalOrderId },
    });

    if (!entity) {
      return null;
    }

    return this.toDomain(entity);
  }

  /**
   * Batch-find by internal order ID (#1995) — single `IN (...)` query, no
   * pagination. Ids with no matching row are simply absent from the result.
   */
  async findByIds(internalOrderIds: string[]): Promise<OrderRecord[]> {
    if (internalOrderIds.length === 0) {
      return [];
    }
    const entities = await this.repository.find({
      where: { internalOrderId: In(internalOrderIds) },
    });
    return entities.map((e) => this.toDomain(e));
  }

  /**
   * Exact match on the snapshot's order number, with `searchText` LIKE as the
   * indexed pre-filter.
   */
  async findInternalIdsByOrderNumber(orderNumber: string, limit: number): Promise<string[]> {
    const normalized = normalizeOrderSearchText(orderNumber);
    if (normalized.length === 0) return [];
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'internalOrderId')
      .where('rec."searchText" LIKE :pattern ESCAPE \'\\\'', {
        pattern: `%${OrderRecordRepository.escapeLikePattern(normalized)}%`,
      })
      .andWhere(`rec."orderSnapshot"->>'orderNumber' = :orderNumber`, { orderNumber })
      .limit(limit)
      .getRawMany<{ internalOrderId: string }>();
    return rows.map((row) => row.internalOrderId);
  }

  async findForGiftReport(
    filters: { from: Date; to: Date; sourceConnectionId?: string; scope: 'gifts' | 'bundles' },
    page: { afterId: string | null; limit: number }
  ): Promise<OrderRecord[]> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .where(`rec."recordStatus" = 'ready'`)
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere('rec."placedAt" >= :giftFrom', { giftFrom: filters.from })
      .andWhere('rec."placedAt" < :giftTo', { giftTo: filters.to });
    if (filters.scope === 'gifts') {
      qb.andWhere(
        `(jsonb_path_exists(rec."orderSnapshot", '$.items[*].gift')
          OR rec."orderEdits" -> 'addedLines' IS NOT NULL
          OR jsonb_path_exists(rec."lineExpansion", '$.** ? (@.giftSlot == true)'))`
      );
    } else {
      qb.andWhere('rec."lineExpansion" IS NOT NULL');
    }
    if (filters.sourceConnectionId !== undefined) {
      qb.andWhere('rec."sourceConnectionId" = :giftConnection', {
        giftConnection: filters.sourceConnectionId,
      });
    }
    if (page.afterId !== null) {
      qb.andWhere('rec."internalOrderId" > :giftAfter', { giftAfter: page.afterId });
    }
    const entities = await qb.orderBy('rec."internalOrderId"', 'ASC').limit(page.limit).getMany();
    return entities.map((entity) => this.toDomain(entity));
  }

  /**
   * Batch earliest-order-date lookup by source connection (#2083). One
   * `GROUP BY` aggregate query, not a per-connection fan-out — mirrors
   * `findByIds`'s "absent id = no match" convention for connections with
   * zero rows. Deliberately unfiltered by `recordStatus` — see the port's
   * JSDoc for why no `NOT_MAPPING_OR_DELETED`-style gate applies here.
   */
  async findEarliestOrderDateByConnection(connectionIds: string[]): Promise<Map<string, Date>> {
    if (connectionIds.length === 0) {
      return new Map();
    }

    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('rec.sourceConnectionId', 'source_connection_id')
      .addSelect(`MIN(COALESCE(rec."placedAt", rec."createdAt"))`, 'earliest_at')
      .where('rec.sourceConnectionId IN (:...connectionIds)', { connectionIds })
      .groupBy('rec.sourceConnectionId')
      .getRawMany<{ source_connection_id: string; earliest_at: Date }>();

    return new Map(rows.map((row) => [row.source_connection_id, row.earliest_at]));
  }

  /**
   * Four short index scans per connection instead of an aggregate over the whole
   * table. An order without `placedAt` counts by `createdAt`, so each half has its
   * own index.
   *
   * The last order is looked up by (connection, time) as one pair. With
   * `connection = x ORDER BY time LIMIT 1` Postgres may walk an index on time
   * alone, which for a connection with no orders reads every order there is.
   */
  async findActivityByConnection(
    connectionIds: readonly string[],
    timeZone: string
  ): Promise<Map<string, OrderActivity>> {
    if (connectionIds.length === 0) return new Map();
    const of = `FROM "order_records" rec WHERE rec."sourceConnectionId" = connection.id`;
    const midnight = `date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2`;
    const last = (time: string, half: string): string =>
      `(SELECT CASE WHEN latest.id = connection.id THEN latest.at END FROM (
            SELECT rec."sourceConnectionId" AS id, rec.${time} AS at FROM "order_records" rec
            WHERE ${half} AND (rec."sourceConnectionId", rec.${time}) <= (connection.id, 'infinity')
            ORDER BY rec."sourceConnectionId" DESC, rec.${time} DESC LIMIT 1
          ) latest)`;
    const rows = (await this.repository.query(
      `SELECT connection.id AS "id",
        (SELECT COUNT(*) ${of} AND rec."placedAt" >= ${midnight})::int
          + (SELECT COUNT(*) ${of} AND rec."placedAt" IS NULL AND rec."createdAt" >= ${midnight})::int AS "today",
        GREATEST(
          ${last('"placedAt"', 'rec."placedAt" IS NOT NULL')},
          ${last('"createdAt"', 'rec."placedAt" IS NULL')}
        ) AS "last"
      FROM unnest($1::uuid[]) AS connection(id)`,
      [connectionIds, timeZone]
    )) as { id: string; today: number; last: Date | null }[];
    return new Map(
      rows.flatMap(({ id, today, last }) => (last ? [[id, { today, lastOrderAt: last }]] : []))
    );
  }

  async findHeldByReasonCode(
    filter: HeldOrdersFilter,
    page: { afterId: string | null; limit: number }
  ): Promise<OrderRecord[]> {
    if (filter.offerRefs !== undefined && filter.offerRefs.length === 0) {
      return [];
    }
    const qb = this.repository
      .createQueryBuilder('rec')
      .where('rec.recordStatus = :held', { held: 'awaiting_mapping' });
    if (filter.reasonCode !== undefined) {
      // `[code]` is a literal marker, so the pattern's wildcards are only ours.
      qb.andWhere('rec."mappingFailureReason" LIKE :marker', { marker: `%[${filter.reasonCode}]%` });
    }
    if (page.afterId !== null) {
      qb.andWhere('rec.internalOrderId > :afterId', { afterId: page.afterId });
    }
    const itemConditions: string[] = [];
    const params: Record<string, unknown> = {};
    if (filter.packQuantity !== undefined) {
      itemConditions.push(`(item->>'packQuantity')::numeric = :packQuantity`);
      params.packQuantity = filter.packQuantity;
    }
    if (filter.offerRefs !== undefined) {
      const refs = filter.offerRefs.map((ref, i) => {
        params[`refConn${String(i)}`] = ref.connectionId;
        params[`refExt${String(i)}`] = ref.externalId;
        return `(rec."sourceConnectionId" = :refConn${String(i)} AND item->'productRef'->>'type' = 'offer' AND item->'productRef'->>'externalId' = :refExt${String(i)})`;
      });
      itemConditions.push(`(${refs.join(' OR ')})`);
    }
    if (itemConditions.length > 0) {
      qb.andWhere(
        `EXISTS (SELECT 1 FROM jsonb_array_elements(rec."orderSnapshot"->'items') item WHERE ${itemConditions.join(' AND ')})`,
        params
      );
    }
    const entities = await qb.orderBy('rec.internalOrderId', 'ASC').take(page.limit).getMany();
    return entities.map((e) => this.toDomain(e));
  }

  /** Uses the two partial indexes on the reason columns. */
  private static readonly AWAITS_SHOP = `rec."cancelledAt" IS NULL AND (rec."destinationRoutingBlockReason" IN ('source-without-sales-space', 'chosen-shop-unavailable', 'chosen-shop-other-sales-space') OR (rec."salesDocumentBlockReason" IS NOT NULL AND rec."salesDocumentUnresolvedReason" = 'source-without-sales-space'))`;

  async findAwaitingShop(
    sourceConnectionId: string,
    page: { afterId: string | null; limit: number }
  ): Promise<OrderRecord[]> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .where('rec.sourceConnectionId = :sourceConnectionId', { sourceConnectionId })
      .andWhere(OrderRecordRepository.AWAITS_SHOP);
    if (page.afterId !== null) {
      qb.andWhere('rec.internalOrderId > :afterId', { afterId: page.afterId });
    }
    const entities = await qb.orderBy('rec.internalOrderId', 'ASC').take(page.limit).getMany();
    return entities.map((e) => this.toDomain(e));
  }

  async listConnectionsAwaitingShop(): Promise<string[]> {
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('DISTINCT rec.sourceConnectionId', 'id')
      .where(OrderRecordRepository.AWAITS_SHOP)
      .getRawMany<{ id: string }>();
    return rows.map(({ id }) => id);
  }

  async markSentToChosenShop(internalOrderId: string, shopIds: readonly string[]): Promise<void> {
    await this.repository.query(
      `UPDATE "order_records" SET "sentToChosenShop" = true, "syncStatus" = (
         SELECT COALESCE(jsonb_agg(s ORDER BY position), '[]'::jsonb)
         FROM jsonb_array_elements("syncStatus") WITH ORDINALITY AS entry(s, position)
         WHERE s->>'destinationConnectionId' = ANY($2) OR s->>'status' NOT IN ('failed', 'pending', 'skipped_unmapped'))
       WHERE "internalOrderId" = $1 AND (NOT "sentToChosenShop" OR EXISTS (
         SELECT 1 FROM jsonb_array_elements("syncStatus") s
         WHERE s->>'destinationConnectionId' <> ALL($2) AND s->>'status' IN ('failed', 'pending', 'skipped_unmapped')))`,
      [internalOrderId, shopIds]
    );
  }

  async wasSentToChosenShop(internalOrderId: string): Promise<boolean> {
    return this.repository.exist({ where: { internalOrderId, sentToChosenShop: true } });
  }

  async listObservedSourcePaymentMethods(
    connectionId: string,
    since: Date,
    limit: number
  ): Promise<ObservedSourcePaymentMethod[]> {
    // Same normalisation as `normalizeSourcePaymentMethodKey` (trim + lower),
    // done in SQL so case variants group; NULLIF drops a blank id.
    const keyExpr = OrderRecordRepository.PAYMENT_KEY_SQL;
    const labelExpr = `NULLIF(btrim(rec."orderSnapshot"->>'sourcePaymentMethodLabel'), '')`;
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select(keyExpr, 'source_payment_method')
      .addSelect('COUNT(*)', 'order_count')
      .addSelect(`MAX(COALESCE(rec."placedAt", rec."createdAt"))`, 'last_seen_at')
      .addSelect(
        `(array_agg(${labelExpr} ORDER BY COALESCE(rec."placedAt", rec."createdAt") DESC)
          FILTER (WHERE ${labelExpr} IS NOT NULL))[1]`,
        'label'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.PAYMENT_METHOD_FILLABLE_SQL})`,
        'waiting_count'
      )
      .where('rec.sourceConnectionId = :connectionId', { connectionId })
      .andWhere(`COALESCE(rec."placedAt", rec."createdAt") >= :since`, { since })
      .andWhere(`${keyExpr} IS NOT NULL`)
      .groupBy(keyExpr)
      .orderBy('COUNT(*)', 'DESC')
      .addOrderBy(keyExpr, 'ASC')
      .limit(limit)
      .getRawMany<{
        source_payment_method: string;
        order_count: string;
        last_seen_at: Date;
        label: string | null;
        waiting_count: string;
      }>();

    return rows.map((row) => ({
      sourcePaymentMethod: row.source_payment_method,
      orderCount: Number(row.order_count),
      lastSeenAt: row.last_seen_at,
      label: row.label,
      waitingCount: Number(row.waiting_count),
    }));
  }

  async listPaymentMethodFillCandidates(
    connectionId: string,
    key: string,
    limit: number
  ): Promise<PaymentMethodFillCandidate[]> {
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'internal_order_id')
      .addSelect(`rec."orderSnapshot"#>>'{totals,total}'`, 'total')
      .addSelect(`rec."orderSnapshot"#>>'{totals,currency}'`, 'currency')
      .addSelect(`rec."orderSnapshot"->>'paymentStatus'`, 'payment_status')
      .addSelect(`(rec."orderSnapshot"->'codToCollect' IS NOT NULL)`, 'has_cod_to_collect')
      .where('rec.sourceConnectionId = :connectionId', { connectionId })
      .andWhere(`${OrderRecordRepository.PAYMENT_KEY_SQL} = :key`, { key })
      .andWhere(OrderRecordRepository.PAYMENT_METHOD_FILLABLE_SQL)
      .orderBy('rec."createdAt"', 'ASC')
      .limit(limit)
      .getRawMany<{
        internal_order_id: string;
        total: string | null;
        currency: string | null;
        payment_status: string | null;
        has_cod_to_collect: boolean;
      }>();
    return rows.map((row) => ({
      internalOrderId: row.internal_order_id,
      total: Number(row.total),
      currency: row.currency ?? '',
      paymentStatus: row.payment_status,
      hasCodToCollect: row.has_cod_to_collect === true,
    }));
  }

  async fillUnknownPaymentMethod(
    internalOrderId: string,
    method: string,
    snapshotPatch: Record<string, unknown>
  ): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .update(OrderRecordOrmEntity)
      .set({
        paymentMethod: method,
        orderSnapshot: () => `"orderSnapshot" || CAST(:patch AS jsonb)`,
      })
      .where('"internalOrderId" = :internalOrderId', { internalOrderId })
      .andWhere(`("paymentMethod" IS NULL OR "paymentMethod" = 'unknown')`)
      .setParameter('patch', JSON.stringify(snapshotPatch))
      .execute();
    return (result.affected ?? 0) > 0;
  }

  async countOrdersByRoutingCountrySince(
    since: Date
  ): Promise<{ country: string; orderCount: number; waitingCount: number }[]> {
    // ONE grouped query for every market, never one per country. The country
    // expression reads the DELIVERY address, matching what the rule engine
    // routes on (#2518, ADR-066); `#>>` yields NULL rather than throwing when
    // the snapshot has no shippingAddress object at all, and the NULLIF strips
    // a blank one so it groups as "no country" and is then filtered out.
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select(OrderRecordRepository.ROUTING_COUNTRY_EXPR, 'country')
      .addSelect('COUNT(*)', 'order_count')
      // #4489: the SAME scope the order check counts as waiting, so a market's
      // number and the order-check list it links to agree.
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.ORDER_CHECK_SCOPE_SQL} AND ${WAITING_FOR_SALES_DOCUMENT_SQL})`,
        'waiting_count'
      )
      .where(`COALESCE(rec."placedAt", rec."createdAt") >= :since`, { since })
      .andWhere(`${OrderRecordRepository.ROUTING_COUNTRY_EXPR} IS NOT NULL`)
      .groupBy(OrderRecordRepository.ROUTING_COUNTRY_EXPR)
      .orderBy('COUNT(*)', 'DESC')
      // Deterministic tiebreak so two markets with equal counts do not swap
      // places between page loads.
      .addOrderBy(OrderRecordRepository.ROUTING_COUNTRY_EXPR, 'ASC')
      .getRawMany<{ country: string; order_count: string; waiting_count: string }>();

    // pg returns COUNT(*) as a string at the driver level, mirroring the
    // Number() the money columns already get in `toDomain`.
    return rows.map((row) => ({
      country: row.country,
      orderCount: Number(row.order_count),
      waitingCount: Number(row.waiting_count),
    }));
  }

  async findSalesDocumentOrderCheckPage(input: {
    filters: SalesDocumentOrderCheckFilters;
    since: Date;
    limit: number;
    cursor?: SalesDocumentOrderCheckCursor;
  }): Promise<SalesDocumentOrderCheckRow[]> {
    const qb = this.buildSalesDocumentOrderCheckQuery(input.filters, input.since);
    const tab = input.filters.tab ?? 'waiting';
    if (tab === 'waiting') {
      qb.andWhere(WAITING_FOR_SALES_DOCUMENT_SQL);
    } else if (tab === 'issued') {
      qb.andWhere(HAS_SALES_DOCUMENT_SQL);
    } else {
      qb.andWhere(`(${HAS_SALES_DOCUMENT_SQL} OR ${WAITING_FOR_SALES_DOCUMENT_SQL})`);
    }
    if (input.cursor) {
      // Compared at full precision, so same-millisecond rows are neither
      // skipped nor repeated (see SALES_DOCUMENT_PLACED_AT_KEY_SQL).
      const at = OrderRecordRepository.ORDER_CHECK_AT_EXPR;
      qb.andWhere(
        `(${at}, rec."internalOrderId") < (CAST(:cursorAt AS timestamptz), :cursorId)`,
        { cursorAt: input.cursor.at, cursorId: input.cursor.id }
      );
    }
    const { entities, raw } = await qb
      .addSelect(SALES_DOCUMENT_PLACED_AT_KEY_SQL, 'order_check_at')
      .orderBy(OrderRecordRepository.ORDER_CHECK_AT_EXPR, 'DESC')
      .addOrderBy('rec."internalOrderId"', 'DESC')
      .limit(input.limit)
      .getRawAndEntities<{ order_check_at: string }>();
    // No join, so the raw rows line up one to one with the entities.
    return entities.map((entity, index) => ({
      record: this.toDomain(entity),
      cursorAt: raw[index].order_check_at,
    }));
  }

  async countSalesDocumentOrderCheck(
    filters: SalesDocumentOrderCheckFilters,
    since: Date
  ): Promise<{ waiting: number; issued: number }> {
    const row = await this.buildSalesDocumentOrderCheckQuery(filters, since)
      .select(`COUNT(*) FILTER (WHERE ${WAITING_FOR_SALES_DOCUMENT_SQL})`, 'waiting')
      .addSelect(`COUNT(*) FILTER (WHERE ${HAS_SALES_DOCUMENT_SQL})`, 'issued')
      .getRawOne<{ waiting: string; issued: string }>();
    return { waiting: Number(row?.waiting ?? 0), issued: Number(row?.issued ?? 0) };
  }

  /** Every order-check filter except `tab` (#4489); the caller adds the tab and the order. */
  private buildSalesDocumentOrderCheckQuery(
    filters: SalesDocumentOrderCheckFilters,
    since: Date
  ): SelectQueryBuilder<OrderRecordOrmEntity> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .where(`${OrderRecordRepository.ORDER_CHECK_AT_EXPR} >= :since`, { since })
      .andWhere(OrderRecordRepository.ORDER_CHECK_SCOPE_SQL);

    if (filters.country !== undefined) {
      qb.andWhere(`${OrderRecordRepository.ROUTING_COUNTRY_EXPR} = :country`, {
        country: filters.country.trim().toUpperCase(),
      });
    }
    if (filters.connectionId !== undefined) {
      qb.andWhere('rec."sourceConnectionId" = :sourceConnectionId', {
        sourceConnectionId: filters.connectionId,
      });
    }
    if (filters.sourceUnknown === true) {
      qb.andWhere('rec."sourceConnectionId" = :systemSourceConnectionId', {
        systemSourceConnectionId: SYSTEM_SOURCE_CONNECTION_ID,
      });
    }
    if (filters.q !== undefined) {
      // The orders list search: the same normalised `searchText` column.
      const normalized = normalizeOrderSearchText(filters.q);
      if (normalized.length > 0) {
        qb.andWhere(`rec."searchText" LIKE :orderCheckSearch ESCAPE '\\'`, {
          orderCheckSearch: `%${OrderRecordRepository.escapeLikePattern(normalized)}%`,
        });
      }
    }
    // `buyerTaxId`: NULL = not asserted, '' = asserted none, otherwise the id.
    if (filters.tax === 'yes') qb.andWhere(`rec."buyerTaxId" <> ''`);
    else if (filters.tax === 'no') qb.andWhere(`rec."buyerTaxId" = ''`);
    else if (filters.tax === 'unknown') qb.andWhere('rec."buyerTaxId" IS NULL');

    if (filters.wants === 'yes') qb.andWhere('rec."buyerWantsInvoice" = true');
    else if (filters.wants === 'no') qb.andWhere('rec."buyerWantsInvoice" = false');
    else if (filters.wants === 'unknown') qb.andWhere('rec."buyerWantsInvoice" IS NULL');

    if (filters.amountFrom !== undefined) {
      qb.andWhere('rec."totalAmount" >= :amountFrom', { amountFrom: filters.amountFrom });
    }
    if (filters.amountBelow !== undefined) {
      qb.andWhere('rec."totalAmount" < :amountBelow', { amountBelow: filters.amountBelow });
    }
    if (filters.currency !== undefined) {
      qb.andWhere('rec."currency" = :currency', { currency: filters.currency.trim().toUpperCase() });
    }
    if (filters.payment === 'unknown') {
      qb.andWhere(`(rec."paymentMethod" IS NULL OR rec."paymentMethod" = 'unknown')`);
    } else if (filters.payment !== undefined) {
      qb.andWhere('rec."paymentMethod" = :paymentMethod', { paymentMethod: filters.payment });
    }
    return qb;
  }

  async getDeliveryCountryFacts(
    sourceConnectionId: string,
    since: Date
  ): Promise<DeliveryCountryFact[]> {
    const countryExpr = OrderRecordRepository.ROUTING_COUNTRY_EXPR;
    const windowExpr = `COALESCE(rec."placedAt", rec."createdAt") >= :since`;

    // Query 1: orders per (country, currency). Summing the currency rows gives
    // the order count and the biggest row names the currency, so one grouped
    // read serves both. The 20-country cap bounds every later query.
    const countRows = await this.repository
      .createQueryBuilder('rec')
      .select(countryExpr, 'country')
      .addSelect('rec.currency', 'currency')
      .addSelect('COUNT(*)', 'order_count')
      .where('rec.sourceConnectionId = :sourceConnectionId', { sourceConnectionId })
      .andWhere(windowExpr, { since })
      .andWhere(`${countryExpr} IS NOT NULL`)
      .groupBy(countryExpr)
      .addGroupBy('rec.currency')
      .getRawMany<{ country: string; currency: string | null; order_count: string }>();

    const ordersByCountry = new Map<string, number>();
    const currencyCounts = new Map<string, Map<string, number>>();
    for (const row of countRows) {
      const count = Number(row.order_count);
      ordersByCountry.set(row.country, (ordersByCountry.get(row.country) ?? 0) + count);
      if (row.currency) {
        const perCurrency = currencyCounts.get(row.country) ?? new Map<string, number>();
        perCurrency.set(row.currency, (perCurrency.get(row.currency) ?? 0) + count);
        currencyCounts.set(row.country, perCurrency);
      }
    }

    const countries = [...ordersByCountry.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 20)
      .map(([country]) => country);
    if (countries.length === 0) {
      return [];
    }

    // Query 2: line rate codes per country, joined through the denormalised
    // line table rather than expanding snapshot JSON.
    const rateRows = await this.repository
      .createQueryBuilder('rec')
      .innerJoin(OrderLineItemOrmEntity, 'oli', 'oli.orderRecordId = rec.internalOrderId')
      .select(countryExpr, 'country')
      .addSelect('oli.taxRate', 'tax_rate')
      .addSelect('COUNT(*)', 'line_count')
      .where('rec.sourceConnectionId = :sourceConnectionId', { sourceConnectionId })
      .andWhere(windowExpr, { since })
      .andWhere(`${countryExpr} IN (:...countries)`, { countries })
      .andWhere('oli.taxRate IS NOT NULL')
      .groupBy(countryExpr)
      .addGroupBy('oli.taxRate')
      .getRawMany<{ country: string; tax_rate: string; line_count: string }>();

    const ratesByCountry = new Map<string, { rate: string; count: number }[]>();
    for (const row of rateRows) {
      const list = ratesByCountry.get(row.country) ?? [];
      list.push({ rate: row.tax_rate, count: Number(row.line_count) });
      ratesByCountry.set(row.country, list);
    }

    // Query 3: the latest READY order per country. Only the items and totals
    // fragments are selected - never the whole snapshot - so no buyer field
    // leaves the database.
    const exampleRows = await this.repository
      .createQueryBuilder('rec')
      .distinctOn([countryExpr])
      .select(countryExpr, 'country')
      .addSelect(`rec."orderSnapshot"->'items'`, 'items')
      .addSelect(`rec."orderSnapshot"->'totals'`, 'totals')
      .where('rec.sourceConnectionId = :sourceConnectionId', { sourceConnectionId })
      .andWhere(windowExpr, { since })
      .andWhere('rec.recordStatus = :ready', { ready: 'ready' })
      .andWhere(`${countryExpr} IN (:...countries)`, { countries })
      .orderBy(countryExpr, 'ASC')
      .addOrderBy('COALESCE(rec."placedAt", rec."createdAt")', 'DESC')
      .getRawMany<{ country: string; items: unknown; totals: unknown }>();

    const exampleByCountry = new Map(
      exampleRows.map((row) => [row.country, toDeliveryCountryExample(row.items, row.totals)])
    );

    return countries.map((country) => {
      const rates = [...(ratesByCountry.get(country) ?? [])].sort(
        (a, b) => b.count - a.count || a.rate.localeCompare(b.rate)
      );
      const currencies = [...(currencyCounts.get(country) ?? new Map<string, number>())].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
      );
      return {
        country,
        orders: ordersByCountry.get(country) ?? 0,
        ratesSeen: rates.map((r) => r.rate),
        currency: currencies[0]?.[0] ?? null,
        example: exampleByCountry.get(country) ?? null,
      };
    });
  }

  /**
   * The WHERE clause shared by every read of this list (#2944).
   *
   * `findMany`, `findManyRows` and `countMany` all start here, so the total can
   * never describe a different set than the page: there is one predicate, and
   * the three methods differ only in what they do after it. This is the list
   * #2843 measured - `COUNT(*)` under `syncStatus @> ...` ran 155x slower than
   * the `LIMIT 20` beside it, because a paged read stops after twenty matches
   * and a count cannot stop at all.
   *
   * Carries no ordering and no page window: {@link buildPagedQuery} adds those,
   * and a count must have neither.
   */
  private buildFilteredQuery(
    filters: OrderRecordFilters
  ): SelectQueryBuilder<OrderRecordOrmEntity> {
    const qb: SelectQueryBuilder<OrderRecordOrmEntity> = this.repository.createQueryBuilder('rec');

    if (filters.sourceConnectionId) {
      qb.andWhere('rec.sourceConnectionId = :sourceConnectionId', {
        sourceConnectionId: filters.sourceConnectionId,
      });
    }
    if (filters.salesSpaceId) {
      qb.andWhere(OrderRecordRepository.OF_SALES_SPACE_SQL, { salesSpaceId: filters.salesSpaceId });
    }

    if (filters.customerId) {
      qb.andWhere('rec.customerId = :customerId', {
        customerId: filters.customerId,
      });
    }

    if (filters.createdFrom) {
      qb.andWhere('rec.createdAt >= :createdFrom', {
        createdFrom: filters.createdFrom,
      });
    }

    if (filters.createdTo) {
      qb.andWhere('rec.createdAt <= :createdTo', {
        createdTo: filters.createdTo,
      });
    }

    // #3534, D35 — the export's own date axis, `placedAt` rather than
    // `createdAt`. An order with a NULL `placedAt` never matches either bound
    // (the ordinary SQL comparison-with-NULL behaviour), which is correct:
    // "placed within this range" cannot be answered for an order with no
    // known placement instant.
    if (filters.placedFrom) {
      qb.andWhere('rec."placedAt" >= :placedFrom', {
        placedFrom: filters.placedFrom,
      });
    }

    if (filters.placedTo) {
      qb.andWhere('rec."placedAt" <= :placedTo', {
        placedTo: filters.placedTo,
      });
    }

    if (filters.syncStatus) {
      // JSONB containment: find orders where any destination has this status
      // 'order' is a reserved word in PostgreSQL so the alias is 'rec'
      qb.andWhere(`rec."syncStatus" @> :syncStatusFilter::jsonb`, {
        syncStatusFilter: JSON.stringify([{ status: filters.syncStatus }]),
      });
    }

    if (filters.recordStatus) {
      qb.andWhere('rec.recordStatus = :recordStatus', { recordStatus: filters.recordStatus });
    }

    if (filters.destinationConnectionId) {
      // JSONB containment — match records whose `syncStatus[]` contains an
      // entry with this destinationConnectionId (#834). Same idiom as the
      // `syncStatus` enum filter above. No GIN index today — acceptable at
      // v1 scale (≤30k rows in the typical 30-day window), file a follow-up
      // if scan time creeps.
      qb.andWhere(`rec."syncStatus" @> :destFilter::jsonb`, {
        destFilter: JSON.stringify([{ destinationConnectionId: filters.destinationConnectionId }]),
      });
    }

    if (filters.updatedSince) {
      qb.andWhere('rec.updatedAt >= :updatedSince', { updatedSince: filters.updatedSince });
    }

    if (filters.dueBefore) {
      // SLA "breaching / overdue" filter (#927) — only records with a known
      // ship-by deadline at or before the cutoff. NULL deadlines are excluded.
      // #4025 - `DUE_BEFORE` is shared with `countByHealth.dueWithin24h`.
      qb.andWhere(OrderRecordRepository.DUE_BEFORE, { dueBefore: filters.dueBefore });
    }

    if (filters.health) {
      this.applyHealthFilter(qb, filters.health);
    }

    if (filters.displayStatus) {
      qb.andWhere(`(${ORDER_DISPLAY_KIND_SQL}) = :displayStatus`, {
        displayStatus: filters.displayStatus,
        ...displayStatusParams(new Date()),
      });
    }

    if (filters.fulfillmentState) {
      this.applyFulfillmentFilter(qb, filters.fulfillmentState);
    }

    if (filters.slaState) {
      this.applySlaFilter(qb, filters.slaState);
    }

    if (filters.cancelled !== undefined) {
      // #1984 — queryable without parsing orderSnapshot. `undefined` means
      // "don't filter"; both `true` and `false` are meaningful predicates.
      qb.andWhere(filters.cancelled ? 'rec.cancelledAt IS NOT NULL' : 'rec.cancelledAt IS NULL');
    }

    if (filters.salesDocumentBlocked !== undefined) {
      // #2100 — an independent axis, deliberately ANDed with `health` rather than
      // folded into it: "synced AND invoicing blocked" is the most common shape of
      // the problem this issue exists to surface.
      qb.andWhere(
        filters.salesDocumentBlocked
          ? OrderRecordRepository.IS_SALES_DOCUMENT_BLOCKED
          : `NOT (${OrderRecordRepository.IS_SALES_DOCUMENT_BLOCKED})`
      );
    }

    if (filters.destinationRoutingBlocked !== undefined) {
      // #2703 / #2704 — its own axis, ANDed with the others exactly like
      // `salesDocumentBlocked`. An order whose routing named an unreachable
      // destination is usually ALSO `needs_attention` (its sync failed), so
      // folding this into `health` would hide one behind the other.
      qb.andWhere(
        filters.destinationRoutingBlocked
          ? OrderRecordRepository.IS_DESTINATION_ROUTING_BLOCKED
          : OrderRecordRepository.NOT_DESTINATION_ROUTING_BLOCKED
      );
    }

    if (filters.waitingInOpenLinker !== undefined) {
      // #3482 — its own axis, ANDed with the others; the same predicate the
      // `waitingInOpenLinker` count reads, so the chip and its rows agree.
      qb.andWhere(
        filters.waitingInOpenLinker
          ? OrderRecordRepository.IS_WAITING_IN_OPENLINKER
          : OrderRecordRepository.NOT_WAITING_IN_OPENLINKER
      );
    }

    if (filters.onPackBench !== undefined) {
      // #3482 — its own axis; the same predicate the `onPackBench` count reads.
      qb.andWhere(
        filters.onPackBench
          ? OrderRecordRepository.IS_ON_PACK_BENCH
          : `NOT (${OrderRecordRepository.IS_ON_PACK_BENCH})`
      );
    }

    if (filters.lifecyclePhase) {
      // #2309 — the derived-phase axis, deliberately ANDed with `health` rather
      // than folded into it (ADR-059, the #2100 trap): a held order is usually
      // also `synced`.
      this.applyLifecyclePhaseFilter(qb, filters.lifecyclePhase);
    }

    if (filters.taxRateConflict !== undefined) {
      // #2254 — its own axis, ANDed with the others exactly like
      // `salesDocumentBlocked`: "issued AND the rates disagree" is the shape
      // this filter exists to find, and it is invisible in every other view.
      qb.andWhere(
        filters.taxRateConflict
          ? OrderRecordRepository.HAS_TAX_RATE_CONFLICT
          : `NOT (${OrderRecordRepository.HAS_TAX_RATE_CONFLICT})`
      );
    }

    if (filters.withGift !== undefined) {
      // #3940 - its own axis, ANDed like `taxRateConflict`: a gifted order is
      // usually also synced, so folding it into `health` would hide one or the other.
      qb.andWhere(
        filters.withGift
          ? OrderRecordRepository.HAS_GIFT
          : `NOT (${OrderRecordRepository.HAS_GIFT})`
      );
    }

    if (filters.withBundle !== undefined) {
      // #3935 - its own axis like `withGift`: a bundle order is usually also synced.
      qb.andWhere(
        filters.withBundle
          ? OrderRecordRepository.HAS_BUNDLE
          : `NOT (${OrderRecordRepository.HAS_BUNDLE})`
      );
    }

    if (filters.giftNotAdded !== undefined) {
      const ids = filters.giftNotAddedOrderIds ?? [];
      if (ids.length > 0) {
        qb.andWhere(
          filters.giftNotAdded
            ? 'rec."internalOrderId" IN (:...giftNotAddedOrderIds)'
            : 'rec."internalOrderId" NOT IN (:...giftNotAddedOrderIds)',
          { giftNotAddedOrderIds: ids }
        );
      } else if (filters.giftNotAdded) {
        qb.andWhere('1 = 0');
      }
    }

    if (filters.giftShopRejected !== undefined) {
      qb.andWhere(
        filters.giftShopRejected
          ? OrderRecordRepository.GIFT_SHOP_REJECTED
          : `NOT (${OrderRecordRepository.GIFT_SHOP_REJECTED})`
      );
    }

    if (filters.omsAttention !== undefined) {
      // #2353 - the OMS inert-state axis, ANDed with `health` exactly like
      // `salesDocumentBlocked` and `taxRateConflict`. It is NOT the
      // `needs_attention` health bucket: that bucket partitions the set and
      // means a sync failure, this means OpenLinker stopped deciding something,
      // and an order is routinely one, the other, or both.
      qb.andWhere(
        filters.omsAttention
          ? OrderRecordRepository.HAS_OMS_ATTENTION
          : `NOT (${OrderRecordRepository.HAS_OMS_ATTENTION})`
      );
    }

    if (filters.omsAttentionReason !== undefined) {
      // #3961 - one named attention reason. The reason is BOUND as a jsonpath
      // variable, never interpolated: it arrives from a query string.
      qb.andWhere(
        `jsonb_path_exists(COALESCE(rec."omsAttention", '[]'::jsonb), '$[*] ? (@.reason == $r)', jsonb_build_object('r', CAST(:omsAttentionReason AS text)))`,
        { omsAttentionReason: filters.omsAttentionReason }
      );
    }

    if (filters.paymentNotSent !== undefined) {
      // #3963 - its own axis, ANDed like `omsAttention`. Reads the flag the
      // writer recomputes in the same statement as the jsonb, served by a
      // partial index, so the filter never scans the jsonb.
      qb.andWhere(
        filters.paymentNotSent
          ? OrderRecordRepository.HAS_PAYMENT_NOT_SENT
          : `NOT (${OrderRecordRepository.HAS_PAYMENT_NOT_SENT})`
      );
    }

    if (filters.paymentStatus && filters.paymentStatus.length > 0) {
      // #4440 - its own axis, ANDed with the rest. A NULL state (the source
      // reported none) never satisfies IN, which is the intended reading.
      qb.andWhere(`(${OrderRecordRepository.PAYMENT_STATE_EXPR}) IN (:...paymentStatus)`, {
        paymentStatus: [...filters.paymentStatus],
      });
    }

    if (filters.activeHoldReason) {
      // #2342 — the hold REASON axis, ANDed with the others. It reads the same
      // #2340 projection column the lifecycle `CASE`'s `held` arm tests, which
      // is what keeps `?phase=held` and `?hold=<reason>` consistent with each
      // other: the second is a strict subset of the first, by construction.
      //
      // A bound parameter, never interpolated: the value reaches here from a
      // request DTO, unlike the phase literals the `CASE` composes, which are
      // compile-time constants off a frozen vocabulary.
      qb.andWhere('rec."activeHoldReason" = :activeHoldReason', {
        activeHoldReason: filters.activeHoldReason,
      });
    }

    if (filters.hasOpenReturn !== undefined) {
      // #2998 — "open" is `returns`' own `all_open` segment predicate, resolved
      // to an id list by the caller BEFORE this query runs (`orders` may not
      // import `returns`). An empty list is a legitimate "nothing is open
      // right now": `true` then matches no row (never all rows), `false`
      // matches every row (never none).
      const openIds = filters.openReturnOrderIds ?? [];
      if (openIds.length > 0) {
        qb.andWhere(
          filters.hasOpenReturn
            ? 'rec."internalOrderId" IN (:...openReturnOrderIds)'
            : 'rec."internalOrderId" NOT IN (:...openReturnOrderIds)',
          { openReturnOrderIds: openIds }
        );
      } else if (filters.hasOpenReturn) {
        qb.andWhere('1 = 0');
      }
      // `hasOpenReturn: false` with an empty id list adds no arm — every row
      // already qualifies, and `NOT IN (empty list)` is a SQL trap best avoided.
    }

    if (filters.tagId !== undefined) {
      // #3532 — same-context join, unlike the tracking-number / open-return
      // axes above (both tables live in `orders`).
      qb.andWhere(
        'EXISTS (SELECT 1 FROM order_tag_assignments ota WHERE ota."internalOrderId" = rec."internalOrderId" AND ota."tagId" = :tagId)',
        { tagId: filters.tagId }
      );
    }

    if (filters.untagged) {
      qb.andWhere(
        'NOT EXISTS (SELECT 1 FROM order_tag_assignments ota WHERE ota."internalOrderId" = rec."internalOrderId")'
      );
    }

    if (filters.packed !== undefined) {
      // #2997 — "is it packed" as an operator-facing scan axis, exactly like
      // `cancelled` / `salesDocumentBlocked` above. Plain indexed IS [NOT]
      // NULL test on `packedAt` (#2287), so this stays on the cheap side of
      // `docs/engineering-standards.md § When A Paginated Total Is Expensive`
      // and needs no second-stage treatment.
      qb.andWhere(filters.packed ? 'rec."packedAt" IS NOT NULL' : 'rec."packedAt" IS NULL');
    }

    if (filters.hasBuyerNote !== undefined) {
      // #3538 - denormalized boolean, indexed, so the list total never expands
      // the snapshot JSONB. `true` also requires `recordStatus = 'ready'` (N-20):
      // an order that went back to `awaiting_mapping` keeps the flag but is not
      // one an operator can work on. `false` is deliberately unchanged.
      qb.andWhere(
        filters.hasBuyerNote
          ? OrderRecordRepository.HAS_ACTIONABLE_BUYER_NOTE
          : 'rec."hasBuyerNote" = false'
      );
    }

    if (filters.hasUnreadBuyerMessages !== undefined) {
      // #3608 - denormalised count written by the buyer-messages service, so the
      // list never joins another context's table. Never an OrderHealth bucket (D22).
      qb.andWhere(
        filters.hasUnreadBuyerMessages
          ? OrderRecordRepository.HAS_UNREAD_BUYER_MESSAGES
          : 'rec."unreadBuyerMessages" = 0'
      );
    }

    // #4289: hidden orders are out of the default list and search. `hidden: true`
    // is the explicit "show hidden" view. Detail reads (`findById`) do not go
    // through this builder, so a direct link to a hidden order still opens.
    qb.andWhere(OrderRecordRepository.hiddenScopePredicate(filters.hidden));

    if (filters.search !== undefined) {
      // #3527 — free-text search over the denormalized, diacritic-folded
      // `searchText` column, GIN-trigram-indexed. Normalizing the incoming
      // query with the SAME function that wrote the column is what keeps the
      // two from drifting apart (the `DestinationCategory.search` precedent).
      //
      // A query that normalizes to nothing (blank, or pure punctuation/
      // diacritics the fold strips entirely) is treated as "don't filter"
      // rather than "match nothing" — the same posture an absent `search`
      // already has, and the one a blank search box should have.
      const normalized = normalizeOrderSearchText(filters.search);
      if (normalized.length > 0) {
        const pattern = `%${OrderRecordRepository.escapeLikePattern(normalized)}%`;
        const trackingOrderIds = filters.searchTrackingOrderIds ?? [];
        const idNeedle = OrderRecordRepository.toOrderIdNeedle(normalized);
        const idPattern =
          idNeedle === null ? null : `%${OrderRecordRepository.escapeLikePattern(idNeedle)}%`;
        // #4229 - the id predicate is built separately from the text one, so it
        // can drop dashes and the shared prefix; `null` means "do not match ids".
        const matches = ['rec."searchText" LIKE :searchPattern ESCAPE \'\\\''];
        const params: Record<string, unknown> = { searchPattern: pattern };
        if (idPattern !== null) {
          matches.push('rec."internalOrderId" LIKE :searchIdPattern ESCAPE \'\\\'');
          params.searchIdPattern = idPattern;
        }
        if (trackingOrderIds.length > 0) {
          // #3528 - the tracking-number search resolves a shipment's owning
          // order BEFORE `orders` is ever asked (`orders` must not import
          // `shipping`, which already depends on `orders`), so by the time
          // this filter runs it is just a plain id list. ORed with the text
          // match, never ANDed: both are alternate ways ONE query can match
          // an order, not two conditions the order must satisfy together.
          matches.push('rec."internalOrderId" IN (:...searchTrackingOrderIds)');
          params.searchTrackingOrderIds = trackingOrderIds;
        }
        qb.andWhere(`(${matches.join(' OR ')})`, params);
      }
    }

    return qb;
  }

  /**
   * The substring to match against `internalOrderId`, or `null` when the query
   * should not match ids at all (#4229 review). Every id is
   * `ol_order_<uuid without dashes>`, so dashes are dropped (a UUID pasted from
   * a log still matches), the shared prefix is stripped, and a query that lies
   * inside the prefix (`ol`, `order`, `_`) or is under 3 characters is refused -
   * it would match every order and only add noise to a text search.
   */
  private static toOrderIdNeedle(normalized: string): string | null {
    const prefix = 'ol_order_';
    let needle = normalized.replace(/-/g, '');
    if (prefix.includes(needle)) {
      return null;
    }
    if (needle.startsWith(prefix)) {
      needle = needle.slice(prefix.length);
    }
    return needle.length >= 3 ? needle : null;
  }

  /** Escape LIKE metacharacters so a search term is matched literally. */
  private static escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
  }

  /** {@link buildFilteredQuery} plus this list's ordering and page window. */
  private buildPagedQuery(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): SelectQueryBuilder<OrderRecordOrmEntity> {
    const qb = this.buildFilteredQuery(filters);
    this.applySort(qb, filters.sort, filters.dir);
    // #4624: "18" also matches #1180-#1189, which are newer; the order whose
    // number IS the term must not fall off the first page behind them.
    const exact = filters.search?.trim() ?? '';
    if (exact.length > 0) {
      qb.orderBy({
        [`CASE WHEN rec."orderSnapshot"->>'orderNumber' = :searchExactNumber THEN 0 ELSE 1 END`]: 'ASC',
        ...qb.expressionMap.orderBys,
      }).setParameter('searchExactNumber', exact);
    }
    return qb.take(pagination.limit).skip(pagination.offset);
  }

  async findMany(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): Promise<PaginatedOrderRecords> {
    // Deliberately still ONE `getManyAndCount()` rather than `findManyRows()` +
    // `countMany()`, so `?withTotal=true` - the default - emits exactly the two
    // statements it emitted before #2944, on the one query runner it emitted
    // them on. Composing would be an unmeasured second change (two pool
    // connections per list request) inside a change about something else.
    //
    // It is NOT because the count is skipped for a short page. Read against
    // typeorm@0.3.17: `getManyAndCount` awaits `executeEntitiesAndRawResults`
    // and then `executeCountQuery`, unconditionally and sequentially, with no
    // short-page branch. The count always runs - which is the argument for
    // splitting it out, not against.
    const [entities, total] = await this.buildPagedQuery(filters, pagination).getManyAndCount();

    return {
      items: entities.map((e) => this.toDomain(e)),
      total,
    };
  }

  async findManyRows(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): Promise<OrderRecord[]> {
    const entities = await this.buildPagedQuery(filters, pagination).getMany();
    return entities.map((e) => this.toDomain(e));
  }

  async countMany(filters: OrderRecordFilters): Promise<number> {
    return this.buildFilteredQuery(filters).getCount();
  }

  /**
   * Derived-health count summary (#929).
   *
   * One aggregate query partitioning every in-scope record into exactly one
   * bucket via `COUNT(*) FILTER (...)`. The bucket predicates encode the
   * canonical precedence documented on `OrderHealthValues` — and are the SQL
   * twin of the FE `deriveOrderHealth` helper; keep both in lockstep.
   *
   * No GIN index on `syncStatus` today — full scan is acceptable at v1 scale
   * (same trade-off noted on the `findMany` JSONB filters); revisit with an
   * index if scan time creeps.
   */
  async countByHealth(filters: OrderHealthSummaryFilters): Promise<OrderHealthSummary> {
    const notMappingOrDeleted = OrderRecordRepository.NOT_MAPPING_OR_DELETED;
    const qb = this.repository
      .createQueryBuilder('rec')
      .select('COUNT(*)', 'total')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.IS_SOURCE_DELETED})`,
        'source_deleted'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE NOT (${OrderRecordRepository.IS_SOURCE_DELETED}) AND ${OrderRecordRepository.IS_MAPPING})`,
        'awaiting_mapping'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notMappingOrDeleted} AND ${OrderRecordRepository.HAS_FAILED})`,
        'needs_attention'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notMappingOrDeleted} AND NOT (${OrderRecordRepository.HAS_FAILED}) AND ${OrderRecordRepository.IS_SYNCED_HEALTH})`,
        'synced'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notMappingOrDeleted} AND NOT (${OrderRecordRepository.HAS_FAILED}) AND NOT (${OrderRecordRepository.IS_SYNCED_HEALTH}))`,
        'awaiting_dispatch'
      )
      // #2100 — ORTHOGONAL to the five buckets above, not a sixth partition
      // member: this predicate deliberately carries no `notMappingOrDeleted`
      // guard, so a blocked order is counted here AND in whichever health bucket
      // it belongs to. `total` still equals the sum of the five.
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.IS_SALES_DOCUMENT_BLOCKED})`,
        'sales_document_blocked'
      )
      // #2254 — its own count, so it is never inside `sales_document_blocked`.
      // The two populations overlap freely: an order can be both blocked and in
      // conflict, and printing one number twice is what the separate field
      // avoids.
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_TAX_RATE_CONFLICT})`,
        'tax_rate_conflict'
      )
      // #2254 — the oldest still-held order, so the chip label can carry an age
      // rather than a bare count. MIN over the held population only; NULL when
      // nothing is held, which the caller renders as no age clause at all.
      // #2353 - the OMS inert-state count, folded here so the chip's number is
      // scoped by the same filters as the rows beneath it. `countOrdersWithOmsAttention`
      // is retained beside it and is NOT redundant: it answers the unscoped
      // question the who-decides page asks, which has no filter scope to pass.
      // Both read HAS_OMS_ATTENTION, so there is one predicate and no drift.
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_OMS_ATTENTION})`,
        'oms_attention'
      )
      // #3963 - same predicate as the filter arm, so the chip and its rows agree.
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_PAYMENT_NOT_SENT})`,
        'payment_not_sent'
      )
      // #2703 / #2704 — its own count, never inside any health bucket. Reads the
      // SAME predicate the filter arm does, so the chip's number and the rows it
      // reveals can never disagree (#2100's badge/count/filter rule).
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.IS_DESTINATION_ROUTING_BLOCKED})`,
        'destination_routing_blocked'
      )
      // #3482 — two more counts beside the partition, never inside it. Each
      // reads the SAME predicate as its filter arm.
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.IS_WAITING_IN_OPENLINKER})`,
        'waiting_in_openlinker'
      )
      .addSelect(
        `MIN(rec."fulfillmentBlockedAt") FILTER (WHERE ${OrderRecordRepository.IS_WAITING_IN_OPENLINKER})`,
        'waiting_in_openlinker_oldest_at'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.IS_ON_PACK_BENCH})`,
        'on_pack_bench'
      )
      .addSelect(
        `MIN(rec."salesDocumentBlockedAt") FILTER (WHERE ${OrderRecordRepository.IS_SALES_DOCUMENT_BLOCKED})`,
        'sales_document_blocked_oldest_at'
      )
      // #2554 — its own count, never inside `sales_document_blocked`:
      // `IS_SALES_DOCUMENT_BLOCKED` is built from `SalesDocumentAttentionReasonValues`,
      // which already excludes `'trigger-model-manual'` (ADR-041 §54), so this
      // predicate and that one are mutually exclusive by construction.
      .addSelect(
        `COUNT(*) FILTER (WHERE rec."salesDocumentBlockReason" = 'trigger-model-manual')`,
        'sales_document_issued_on_request'
      );

    // #4025 - counts for the redesigned orders filters. Every one reads the
    // SAME predicate its list filter arm uses, and the three `attention_*`
    // totals are UNIONS (an order matching two members counts once), which is
    // why they are computed here rather than summed in the browser.
    const now = new Date();
    const openReturnIds = filters.openReturnOrderIds ?? [];
    const hasOpenReturn =
      openReturnIds.length > 0 ? `rec."internalOrderId" IN (:...summaryOpenReturnIds)` : 'FALSE';
    const giftNotAddedIds = filters.giftNotAddedOrderIds ?? [];
    const giftNotAdded =
      giftNotAddedIds.length > 0
        ? `rec."internalOrderId" IN (:...summaryGiftNotAddedIds)`
        : 'FALSE';
    const notShipped = OrderRecordRepository.STILL_TO_SHIP;
    // SLA overdue OR at risk == not shipped with a deadline at or before the
    // at-risk cutoff - the union of `applySlaFilter`'s two arms.
    const slaLate = `${notShipped} AND rec."dispatchByAt" IS NOT NULL AND rec."dispatchByAt" <= :summarySlaCutoff`;
    // Bound under its own name so a list-filter `:dueBefore` on a shared scope
    // can never replace the summary's window.
    const dueSoon = OrderRecordRepository.DUE_BEFORE.replace(':dueBefore', ':summaryDueBefore');
    const stuck = [
      OrderRecordRepository.IS_SALES_DOCUMENT_BLOCKED,
      OrderRecordRepository.HAS_OMS_ATTENTION,
      OrderRecordRepository.IS_DESTINATION_ROUTING_BLOCKED,
      OrderRecordRepository.IS_WAITING_IN_OPENLINKER,
      OrderRecordRepository.HAS_TAX_RATE_CONFLICT,
    ]
      .map((predicate) => `(${predicate})`)
      .join(' OR ');
    const toHandle = [
      OrderRecordRepository.IS_ON_PACK_BENCH,
      OrderRecordRepository.HAS_ACTIONABLE_BUYER_NOTE,
      OrderRecordRepository.HAS_UNREAD_BUYER_MESSAGES,
      hasOpenReturn,
    ]
      .map((predicate) => `(${predicate})`)
      .join(' OR ');
    qb.addSelect(`COUNT(*) FILTER (WHERE ${hasOpenReturn})`, 'open_return')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_ACTIONABLE_BUYER_NOTE})`,
        'has_buyer_note'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_UNREAD_BUYER_MESSAGES})`,
        'has_unread_buyer_messages'
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_GIFT})`, 'with_gift')
      .addSelect(`COUNT(*) FILTER (WHERE ${OrderRecordRepository.HAS_BUNDLE})`, 'with_bundle')
      .addSelect(`COUNT(*) FILTER (WHERE ${giftNotAdded})`, 'gift_not_added')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.GIFT_SHOP_REJECTED})`,
        'gift_shop_rejected'
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${dueSoon})`, 'due_within_24h')
      .addSelect(`COUNT(*) FILTER (WHERE (${slaLate}) OR (${dueSoon}))`, 'attention_late_to_ship')
      .addSelect(`COUNT(*) FILTER (WHERE ${stuck})`, 'attention_stuck')
      .addSelect(`COUNT(*) FILTER (WHERE ${toHandle})`, 'attention_to_handle')
      .setParameters({
        summaryDueBefore: new Date(now.getTime() + DUE_WITHIN_WINDOW_MS),
        summarySlaCutoff: new Date(now.getTime() + SLA_AT_RISK_WINDOW_MS),
        ...(openReturnIds.length > 0 ? { summaryOpenReturnIds: openReturnIds } : {}),
        ...(giftNotAddedIds.length > 0 ? { summaryGiftNotAddedIds: giftNotAddedIds } : {}),
      });

    OrderRecordRepository.applySummaryScope(qb, filters);

    // #4025 - per-source counts with the source axis itself removed, so the
    // Source filter keeps a number beside every option while one is selected.
    // Independent of the main aggregate, so the two scans run concurrently.
    const bySourceQb = this.repository
      .createQueryBuilder('rec')
      .select('rec."sourceConnectionId"', 'source_connection_id')
      .addSelect('COUNT(*)', 'count')
      .groupBy('rec."sourceConnectionId"');
    OrderRecordRepository.applySummaryScope(bySourceQb, {
      ...filters,
      sourceConnectionId: undefined,
    });

    // #3597 - per hold reason, for the "On hold" filter section.
    const byHoldReasonQb = this.repository
      .createQueryBuilder('rec')
      .select('rec."activeHoldReason"', 'hold_reason')
      .addSelect('COUNT(*)', 'count')
      .where('rec."activeHoldReason" IS NOT NULL')
      .groupBy('rec."activeHoldReason"');
    OrderRecordRepository.applySummaryScope(byHoldReasonQb, filters);

    const [raw, bySourceRows, byHoldReasonRows] = await Promise.all([
      qb.getRawOne<{
        total: string;
        source_deleted: string;
        awaiting_mapping: string;
        needs_attention: string;
        synced: string;
        awaiting_dispatch: string;
        sales_document_blocked: string;
        tax_rate_conflict: string;
        oms_attention: string;
        payment_not_sent: string;
        destination_routing_blocked: string;
        waiting_in_openlinker: string;
        waiting_in_openlinker_oldest_at: Date | null;
        on_pack_bench: string;
        sales_document_blocked_oldest_at: Date | null;
        sales_document_issued_on_request: string;
        open_return: string;
        has_buyer_note: string;
        has_unread_buyer_messages: string;
        with_gift: string;
        with_bundle: string;
        gift_not_added: string;
        gift_shop_rejected: string;
        due_within_24h: string;
        attention_late_to_ship: string;
        attention_stuck: string;
        attention_to_handle: string;
      }>(),
      bySourceQb.getRawMany<{ source_connection_id: string; count: string }>(),
      byHoldReasonQb.getRawMany<{ hold_reason: string; count: string }>(),
    ]);
    const bySource: Record<string, number> = {};
    for (const row of bySourceRows) {
      bySource[row.source_connection_id] = Number(row.count);
    }

    return {
      total: Number(raw?.total ?? 0),
      sourceDeleted: Number(raw?.source_deleted ?? 0),
      awaitingMapping: Number(raw?.awaiting_mapping ?? 0),
      needsAttention: Number(raw?.needs_attention ?? 0),
      synced: Number(raw?.synced ?? 0),
      awaitingDispatch: Number(raw?.awaiting_dispatch ?? 0),
      salesDocumentBlocked: Number(raw?.sales_document_blocked ?? 0),
      taxRateConflict: Number(raw?.tax_rate_conflict ?? 0),
      omsAttention: Number(raw?.oms_attention ?? 0),
      paymentNotSent: Number(raw?.payment_not_sent ?? 0),
      destinationRoutingBlocked: Number(raw?.destination_routing_blocked ?? 0),
      waitingInOpenLinker: Number(raw?.waiting_in_openlinker ?? 0),
      waitingInOpenLinkerOldestAt: raw?.waiting_in_openlinker_oldest_at ?? null,
      onPackBench: Number(raw?.on_pack_bench ?? 0),
      salesDocumentBlockedOldestAt: raw?.sales_document_blocked_oldest_at ?? null,
      salesDocumentIssuedOnRequest: Number(raw?.sales_document_issued_on_request ?? 0),
      openReturn: Number(raw?.open_return ?? 0),
      hasBuyerNote: Number(raw?.has_buyer_note ?? 0),
      hasUnreadBuyerMessages: Number(raw?.has_unread_buyer_messages ?? 0),
      withGift: Number(raw?.with_gift ?? 0),
      withBundle: Number(raw?.with_bundle ?? 0),
      giftNotAdded: Number(raw?.gift_not_added ?? 0),
      giftShopRejected: Number(raw?.gift_shop_rejected ?? 0),
      dueWithin24h: Number(raw?.due_within_24h ?? 0),
      bySource,
      byHoldReason: Object.fromEntries(
        byHoldReasonRows.map((row) => [row.hold_reason, Number(row.count)])
      ),
      attention: {
        lateToShip: Number(raw?.attention_late_to_ship ?? 0),
        stuck: Number(raw?.attention_stuck ?? 0),
        toHandle: Number(raw?.attention_to_handle ?? 0),
      },
    };
  }

  /**
   * How many orders show each status (#4664). One GROUP BY over the expression
   * the `displayStatus` filter tests, so a counter equals its rows and the six
   * add up to every order in scope.
   */
  async countByDisplayStatus(
    filters: OrderHealthSummaryFilters
  ): Promise<Record<DisplayStatusKind, number>> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .select(ORDER_DISPLAY_KIND_SQL, 'kind')
      .addSelect('COUNT(*)', 'count')
      .groupBy('1')
      .setParameters(displayStatusParams(new Date()));
    OrderRecordRepository.applySummaryScope(qb, filters);
    const rows = await qb.getRawMany<{ kind: DisplayStatusKind; count: string }>();
    const counts = Object.fromEntries(DisplayStatusKindValues.map((kind) => [kind, 0]));
    for (const row of rows) counts[row.kind] = Number(row.count);
    return counts as Record<DisplayStatusKind, number>;
  }

  async findDisplayStatuses(internalOrderIds: string[]): Promise<Map<string, DisplayStatusKind>> {
    if (internalOrderIds.length === 0) return new Map();
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'id')
      .addSelect(ORDER_DISPLAY_KIND_SQL, 'kind')
      .where('rec."internalOrderId" = ANY(:ids)', { ids: internalOrderIds })
      .setParameters(displayStatusParams(new Date()))
      .getRawMany<{ id: string; kind: DisplayStatusKind }>();
    return new Map(rows.map((row) => [row.id, row.kind]));
  }

  async getFailedSyncValueSummary(
    filters: OrderHealthSummaryFilters
  ): Promise<FailedSyncValueSummary> {
    const notMappingOrDeleted = OrderRecordRepository.NOT_MAPPING_OR_DELETED;
    const stuckPredicate = `${notMappingOrDeleted} AND ${OrderRecordRepository.HAS_FAILED}`;

    const qb = this.repository
      .createQueryBuilder('rec')
      .select(`COUNT(*) FILTER (WHERE ${stuckPredicate})`, 'count')
      .addSelect(
        `COALESCE(SUM(${OrderRecordRepository.TOTAL_EXPR}) FILTER (WHERE ${stuckPredicate}), 0)`,
        'total_value'
      )
      .addSelect(
        `COUNT(DISTINCT (rec."orderSnapshot"#>>'{totals,currency}')) FILTER (WHERE ${stuckPredicate})`,
        'currency_count'
      )
      .addSelect(
        `MIN(${OrderRecordRepository.OLDEST_FAILED_ATTEMPT_AT_EXPR}) FILTER (WHERE ${stuckPredicate})`,
        'oldest_failed_at'
      );

    OrderRecordRepository.applySummaryScope(qb, filters);

    const raw = await qb.getRawOne<{
      count: string;
      total_value: string;
      currency_count: string;
      oldest_failed_at: Date | null;
    }>();

    return {
      count: Number(raw?.count ?? 0),
      totalValue: Number(raw?.total_value ?? 0),
      mixedCurrency: Number(raw?.currency_count ?? 0) > 1,
      oldestFailedAt: raw?.oldest_failed_at ?? null,
    };
  }

  /**
   * Daily, per-connection revenue/order-count aggregates (#1987). One row per
   * `(day, sourceConnectionId)` with at least one matching order; the
   * cancelled/non-cancelled split uses `FILTER (WHERE ...)`, mirroring
   * `getFailedSyncValueSummary`'s `stuckPredicate` idiom.
   *
   * Currency correctness (#2049/ADR-040 follow-up): `order_count`/`revenue`
   * are further restricted to `reportingCurrency IS NOT NULL` — one
   * comparable currency. `revenue` itself is GMV per
   * `docs/specs/metrics-analytics-dashboard.md` — gross, shipping-EXCLUDED
   * merchandise value summed from `order_line_items` and converted via the
   * order's own stamped FX multiplier, never the shipping-inclusive
   * `reportingTotalAmount` directly (#2892; see `buildGrossRevenueOrderAmountSql`)
   * — with the complementary unstamped slice reported separately as
   * `unconverted_count`/
   * `unconverted_value` (native `totalAmount`, informational only) rather
   * than silently mixed in or silently dropped. `cancelled_value` follows the
   * SAME currency-safety split (epic #2452): restricted to the
   * current-era-stamped, cancelled population, with the unstamped remainder
   * reported separately as `cancelled_unconverted_count`/
   * `cancelled_unconverted_value` — it previously summed raw, unrestricted
   * `totalAmount` across every currency in the bucket, which silently mixed
   * currencies into one meaningless total.
   *
   * **Cancellations Value is net-of-VAT and shipping-excluded (#2910).**
   * `docs/specs/metrics-analytics-dashboard.md` defines Cancellations Value as
   * "the NET value of orders placed in the period with cancelled status" —
   * `cancelled_value` therefore no longer sums the shipping-inclusive, gross
   * `reportingTotalAmount` (the same column #2892 deliberately avoided for
   * GMV). It reuses the SAME per-line net-computation machinery Net Sales
   * uses (`buildNetSalesOrderFragments`/`netOrderAmount`), applied to the
   * CANCELLED cohort instead of the non-cancelled one, with the identical
   * exclusion-reporting discipline: a cancelled order with an unresolvable
   * tax rate is excluded from `cancelled_value` and reported instead via
   * `cancelled_net_excluded_count`/`cancelled_net_excluded_value` (native
   * `totalAmount`, informational, mirrors `net_excluded_value`'s
   * convention) — never silently folded in at a guessed rate. The
   * cancellation COHORT itself (every `cancelledAt IS NOT NULL` order,
   * matching Cancellation Rate) is unchanged — only the value field computed
   * for that cohort changed basis.
   *
   * `unconverted_currency` (#1987 scope, not FX-epic scope — `order_records.
   * currency` is the pre-existing native-currency column from #1985, untouched
   * by #2049) labels the `unconverted_value` figure with the one native
   * currency shared by every unconverted, non-cancelled order this
   * day/connection, or `NULL` when that set already mixes currencies. A day
   * with zero unconverted orders also reports `NULL` here (no currency to
   * report), which the aggregation layer must not confuse with "mixed" — see
   * `resolveUniformUnconvertedCurrency`.
   */
  async getDailyOrderAggregates(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    includeBackfilledPreRollout = false
  ): Promise<DailyOrderAggregateRow[]> {
    const notCancelled = 'rec."cancelledAt" IS NULL';
    const isCancelled = 'rec."cancelledAt" IS NOT NULL';
    // Current-era stamp only (#1987 review notes) — `reportingCurrency` never
    // moves once set (ADR-040), so `IS NOT NULL` alone would sum a prior era's
    // figures into `revenue` after an operator changes the reporting setting.
    // A prior-era stamp therefore reads as unconverted, same as never-stamped.
    const isStamped = 'rec."reportingCurrency" = :currentReportingCurrency';
    const isUnconverted = OrderRecordRepository.CURRENCY_MISMATCH_FRAGMENT;
    const stampedAndNotCancelled = `${notCancelled} AND ${isStamped}`;
    const unconvertedAndNotCancelled = `${notCancelled} AND ${isUnconverted}`;
    const stampedAndCancelled = `${isCancelled} AND ${isStamped}`;
    const unconvertedAndCancelled = `${isCancelled} AND ${isUnconverted}`;

    // Net-sales (VAT-exclusive) eligibility — see `buildNetSalesOrderFragments`.
    const { netEligible, netOrderAmount } = this.buildNetSalesOrderFragments(
      includeBackfilledPreRollout
    );
    const netAndNotCancelled = `${stampedAndNotCancelled} AND ${netEligible}`;
    const netExcludedAndNotCancelled = `${stampedAndNotCancelled} AND NOT ${netEligible}`;
    // Cancellations Value (#2910, docs/specs/metrics-analytics-dashboard.md):
    // the spec defines it as "the NET value of orders placed in the period
    // with cancelled status" — VAT-excluded and, since it is derived from
    // `order_line_items` rather than `reportingTotalAmount`, shipping-excluded
    // too (`reportingTotalAmount` is `subtotal + tax + shipping`, #2892). This
    // reuses the SAME `netEligible`/`netOrderAmount` fragments Net Sales uses,
    // applied to the CANCELLED cohort instead of the non-cancelled one, with
    // the identical exclusion-reporting discipline: an order with an
    // unresolvable rate is excluded from `cancelled_value` and counted
    // instead in `cancelled_net_excluded_count`/`cancelled_net_excluded_value`
    // — never silently folded in at a guessed rate.
    const netAndCancelled = `${stampedAndCancelled} AND ${netEligible}`;
    const netExcludedAndCancelled = `${stampedAndCancelled} AND NOT ${netEligible}`;

    // GMV/revenue (#2892) — gross, shipping-EXCLUDED merchandise value from
    // `order_line_items`, never the shipping-inclusive `reportingTotalAmount`.
    // See `buildGrossRevenueOrderAmountSql`.
    const grossRevenueOrderAmount = this.buildGrossRevenueOrderAmountSql();

    // UTC day boundary made explicit (#1987 review, IMPORTANT 2): `placedAt`
    // is `timestamptz`, so a bare `date_trunc('day', ...)` truncates at local
    // midnight per the Postgres session `TimeZone` GUC — on a non-UTC server
    // every bucket would land on the wrong calendar day and silently mismatch
    // `enumerateDayKeys`'s UTC day keys. The trailing `AT TIME ZONE 'UTC'` is
    // required too: without it the column round-trips as a bare `timestamp`,
    // which node-postgres parses in the Node process's own local time,
    // reintroducing the same shift one layer up.
    const utcDay = `date_trunc('day', rec."placedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;

    const qb = this.repository
      .createQueryBuilder('rec')
      .select(utcDay, 'day')
      .addSelect('rec.sourceConnectionId', 'source_connection_id')
      .addSelect(`COUNT(*) FILTER (WHERE ${stampedAndNotCancelled})`, 'order_count')
      .addSelect(
        // Line-derived gross sum in the order's NATIVE currency, converted
        // into the reporting currency via the order's own already-stamped
        // FX multiplier (`reportingTotalAmount / totalAmount`) — the same
        // trick `net_revenue` below already uses, so this never re-looks-up
        // a rate and always reconciles with every other reporting-currency
        // figure on the page (#2892, docs/specs/metrics-analytics-dashboard.md
        // GMV: gross, excluding shipping).
        `COALESCE(SUM((${grossRevenueOrderAmount}) * (rec."reportingTotalAmount" / NULLIF(rec."totalAmount", 0))) FILTER (WHERE ${stampedAndNotCancelled}), 0)`,
        'revenue'
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${unconvertedAndNotCancelled})`, 'unconverted_count')
      .addSelect(
        `COALESCE(SUM(rec."totalAmount") FILTER (WHERE ${unconvertedAndNotCancelled}), 0)`,
        'unconverted_value'
      )
      .addSelect(
        // The DISTINCT count alone ignores NULLs (#1987 review, suggestion
        // 4): a bucket whose unconverted orders are {NULL, 'PLN'} counts one
        // distinct value and would label the whole sum 'PLN' even though one
        // order's native currency is unrecorded. The extra `COUNT(*) FILTER
        // (... currency IS NULL) = 0` arm makes "partly unknown" a third,
        // non-`NULL`-mislabelled outcome alongside "nothing to report" and
        // "mixed".
        `CASE WHEN COUNT(DISTINCT rec."currency") FILTER (WHERE ${unconvertedAndNotCancelled}) <= 1
              AND COUNT(*) FILTER (WHERE ${unconvertedAndNotCancelled} AND rec."currency" IS NULL) = 0
              THEN MAX(rec."currency") FILTER (WHERE ${unconvertedAndNotCancelled})
              ELSE NULL END`,
        'unconverted_currency'
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${isCancelled})`, 'cancelled_count')
      .addSelect(
        // Net-of-VAT, shipping-excluded (#2910) — same construction as
        // `net_revenue` below, restricted to the cancelled, net-eligible
        // population instead of the non-cancelled one.
        `COALESCE(SUM((${netOrderAmount}) * (rec."reportingTotalAmount" / NULLIF(rec."totalAmount", 0))) FILTER (WHERE ${netAndCancelled}), 0)`,
        'cancelled_value'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${unconvertedAndCancelled})`,
        'cancelled_unconverted_count'
      )
      .addSelect(
        `COALESCE(SUM(rec."totalAmount") FILTER (WHERE ${unconvertedAndCancelled}), 0)`,
        'cancelled_unconverted_value'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${netExcludedAndCancelled})`,
        'cancelled_net_excluded_count'
      )
      .addSelect(
        `COALESCE(SUM(rec."totalAmount") FILTER (WHERE ${netExcludedAndCancelled}), 0)`,
        'cancelled_net_excluded_value'
      )
      .addSelect(
        // `isStamped` now filters on `reportingCurrency = :currentReportingCurrency`
        // (#1987 review notes), so every row it matches already carries the
        // same value — no cross-row DISTINCT guard is needed here the way
        // `unconverted_currency` needs one. `NULL` when the bucket has no
        // current-era stamped order (nothing to label), matching
        // `unconverted_currency`'s "nothing to report" convention.
        `MAX(rec."reportingCurrency") FILTER (WHERE ${isStamped})`,
        'reporting_currency'
      )
      .addSelect(
        `COALESCE(SUM((${netOrderAmount}) * (rec."reportingTotalAmount" / NULLIF(rec."totalAmount", 0))) FILTER (WHERE ${netAndNotCancelled}), 0)`,
        'net_revenue'
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${netExcludedAndNotCancelled})`, 'net_excluded_count')
      .addSelect(
        `COALESCE(SUM(rec."totalAmount") FILTER (WHERE ${netExcludedAndNotCancelled}), 0)`,
        'net_excluded_value'
      )
      .groupBy(utcDay)
      .addGroupBy('rec.sourceConnectionId');

    qb.setParameter('currentReportingCurrency', currentReportingCurrency);
    this.applySalesAnalyticsScope(qb, filters);

    const rows = await qb.getRawMany<{
      day: Date;
      source_connection_id: string;
      order_count: string;
      revenue: string;
      unconverted_count: string;
      unconverted_value: string;
      unconverted_currency: string | null;
      cancelled_count: string;
      cancelled_value: string;
      cancelled_unconverted_count: string;
      cancelled_unconverted_value: string;
      cancelled_net_excluded_count: string;
      cancelled_net_excluded_value: string;
      reporting_currency: string | null;
      net_revenue: string;
      net_excluded_count: string;
      net_excluded_value: string;
    }>();

    return rows.map((row) => ({
      day: row.day,
      sourceConnectionId: row.source_connection_id,
      orderCount: Number(row.order_count),
      revenue: Number(row.revenue),
      unconvertedCount: Number(row.unconverted_count),
      unconvertedValue: Number(row.unconverted_value),
      unconvertedCurrency: row.unconverted_currency,
      cancelledCount: Number(row.cancelled_count),
      cancelledValue: Number(row.cancelled_value),
      cancelledUnconvertedCount: Number(row.cancelled_unconverted_count),
      cancelledUnconvertedValue: Number(row.cancelled_unconverted_value),
      cancelledNetExcludedCount: Number(row.cancelled_net_excluded_count),
      cancelledNetExcludedValue: Number(row.cancelled_net_excluded_value),
      reportingCurrency: row.reporting_currency,
      netRevenue: Number(row.net_revenue),
      netExcludedCount: Number(row.net_excluded_count),
      netExcludedValue: Number(row.net_excluded_value),
    }));
  }

  async getHourlyOrderAggregates(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<HourlyOrderAggregateRow[]> {
    // The `order_count` / `revenue` pair of `getDailyOrderAggregates`, verbatim,
    // so the hourly line sums to the daily headline for the same range.
    const stampedAndNotCancelled =
      'rec."cancelledAt" IS NULL AND rec."reportingCurrency" = :currentReportingCurrency';
    const grossRevenueOrderAmount = this.buildGrossRevenueOrderAmountSql();
    // UTC hour, explicit for the same session-TimeZone reason as the daily `utcDay`.
    const utcHour = `date_trunc('hour', rec."placedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;

    const qb = this.repository
      .createQueryBuilder('rec')
      .select(utcHour, 'hour')
      .addSelect(`COUNT(*) FILTER (WHERE ${stampedAndNotCancelled})`, 'order_count')
      .addSelect(
        `COALESCE(SUM((${grossRevenueOrderAmount}) * (rec."reportingTotalAmount" / NULLIF(rec."totalAmount", 0))) FILTER (WHERE ${stampedAndNotCancelled}), 0)`,
        'revenue'
      )
      .groupBy(utcHour)
      .setParameter('currentReportingCurrency', currentReportingCurrency);
    this.applySalesAnalyticsScope(qb, filters);

    const rows = await qb.getRawMany<{ hour: Date; order_count: string; revenue: string }>();
    return rows.map((row) => ({
      hour: row.hour,
      orderCount: Number(row.order_count),
      revenue: Number(row.revenue),
    }));
  }

  /**
   * Data Coverage 'currency' category drill-down (#2464). Paged list of
   * orders whose reporting-currency stamp does not (yet) match the current
   * setting, covering BOTH populations under one combined predicate - a
   * never-stamped row (`reportingCurrency IS NULL`) and a stamped-but-stale
   * row from a prior reporting-currency era (ADR-040) - so the returned
   * `total` is exactly the same figure {@link getDailyOrderAggregates}
   * reports as `unconvertedCount`, summed over the same filters (asserted
   * as a regression guard by the #2464 tests).
   *
   * Deliberately the SAME scope predicate as `unconvertedAndNotCancelled`
   * in {@link getDailyOrderAggregates} (`recordStatus = 'ready'`, resolvable
   * `placedAt`/`totalAmount`, in-range, optional connection, non-cancelled)
   * so the two reads can never silently diverge on what counts as
   * "unconverted". Ordered newest-first so an operator drilling in sees the
   * most recent mismatches first, mirroring `findUnstampedFxOrderIds`'s
   * "most likely to matter" ordering convention.
   */
  async findCurrencyMismatchOrders(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedCurrencyMismatchOrders> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere(OrderRecordRepository.CURRENCY_MISMATCH_FRAGMENT, { currentReportingCurrency })
      .orderBy('rec."placedAt"', 'DESC')
      .take(pagination.limit)
      .skip(pagination.offset);

    this.applySalesAnalyticsScope(qb, filters);

    const [entities, total] = await qb.getManyAndCount();

    return {
      items: entities.map((entity) => ({
        internalOrderId: entity.internalOrderId,
        sourceConnectionId: entity.sourceConnectionId,
        nativeCurrency: entity.currency,
        stampedCurrency: entity.reportingCurrency,
        stampedAt: entity.fxStampedAt,
        // Filled in by `OrderRecordService.getCurrencyMismatchOrders`
        // (#2799), which owns the batched `order_line_items` join — this
        // repository has no line-item access of its own (see the service's
        // doc comment for why the enrichment lives one layer up).
        lineProducts: [],
      })),
      total,
    };
  }

  /**
   * Data Coverage `'currency'` category aggregate-by-connection (#2713) —
   * see the port's JSDoc. Same predicate as {@link findCurrencyMismatchOrders}
   * (`cancelledAt IS NULL`, the currency-mismatch condition, and
   * {@link applySalesAnalyticsScope}), swapping the paginated row hydration
   * for a `GROUP BY rec.sourceConnectionId` count — mirrors
   * {@link getDailyOrderAggregates}'s own `sourceConnectionId` grouping.
   */
  async findCurrencyMismatchOrdersByConnection(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<CoverageConnectionAggregateRow[]> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .select('rec.sourceConnectionId', 'source_connection_id')
      .addSelect('COUNT(*)', 'affected_count')
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere(OrderRecordRepository.CURRENCY_MISMATCH_FRAGMENT, { currentReportingCurrency })
      .groupBy('rec.sourceConnectionId');

    this.applySalesAnalyticsScope(qb, filters);

    const rows = await qb.getRawMany<{ source_connection_id: string; affected_count: string }>();

    return rows.map((row) => ({
      sourceConnectionId: row.source_connection_id,
      affectedCount: Number(row.affected_count),
    }));
  }

  /**
   * Currency-restatement enumeration page (#2468) — see the port's JSDoc for
   * why this is keyset-ordered on `internalOrderId` rather than reusing
   * {@link findCurrencyMismatchOrders}' `placedAt DESC`.
   *
   * `select`-narrowed to the one column the caller actually uses — the id it
   * repairs — so a page of `orderSnapshot` JSONB is never hydrated for
   * nothing (same reasoning as {@link findUnstampedFxOrderIds}). Used to also
   * select `sourceConnectionId` for a child job to carry; #2776 replaced the
   * child job with an in-process stamp that re-reads the full `OrderRecord`
   * (connection included) itself, so that column became a per-row cost with
   * no consumer.
   */
  async findCurrencyMismatchOrderRefsAfter(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    page: { afterOrderId: string | null; limit: number }
  ): Promise<string[]> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'internal_order_id')
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere(OrderRecordRepository.CURRENCY_MISMATCH_FRAGMENT, { currentReportingCurrency })
      .orderBy('rec."internalOrderId"', 'ASC')
      .limit(page.limit);

    if (page.afterOrderId !== null) {
      qb.andWhere('rec."internalOrderId" > :afterOrderId', { afterOrderId: page.afterOrderId });
    }

    this.applySalesAnalyticsScope(qb, filters);

    const rows = await qb.getRawMany<{ internal_order_id: string }>();
    return rows.map((row) => row.internal_order_id);
  }

  /**
   * Clear one order's ADR-040 FX stamp so the pipeline can re-answer it
   * (#2468). See the port's JSDoc for the full column-by-column rationale and
   * for why this is the ONE writer allowed to move a stamp.
   *
   * The six columns are set in a single guarded statement — the same
   * "the group can never half-apply" shape {@link stampFxIfAbsent} uses — so
   * a partial clear that would violate `ck_order_records_fx_group` is not
   * expressible.
   *
   * The guard is a DISJUNCTION over the three columns that can independently
   * carry FX state (#2775), not `reportingCurrency IS NOT NULL` alone. A row
   * can hold a pinned `fxIntendedCurrency` with no figure at all — the
   * deferred path (`claimFxIntentIfAbsent` pinned an intent, then the provider
   * blipped) and the terminal-marked path (`fxStampedAt` set, no figure, which
   * {@link countRemainingCurrencyMismatch} counts explicitly). Both are inside
   * {@link findCurrencyMismatchOrderRefsAfter}'s population, and for both a
   * figure-only guard matched nothing, left the stale intent behind, and let
   * `resolveIntent` re-pin the currency the operator just moved away from — so
   * the run could never converge.
   *
   * A query builder rather than the object-literal `where`, because TypeORM
   * cannot express an OR across columns in that API. Idempotency is preserved
   * by the disjunction itself: a virgin row (all six columns `NULL`) still
   * matches nothing and reports `false`, so a re-delivered driver job does not
   * re-clear a row the stamp pipeline has already re-answered.
   */
  async clearFxStampForRestatement(internalOrderId: string): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .update(OrderRecordOrmEntity)
      .set({
        reportingCurrency: null,
        reportingTotalAmount: null,
        exchangeRateId: null,
        fxStampedAt: null,
        fxIntendedCurrency: null,
        fxRule: null,
      })
      .where('"internalOrderId" = :internalOrderId', { internalOrderId })
      .andWhere(
        '("reportingCurrency" IS NOT NULL OR "fxIntendedCurrency" IS NOT NULL OR "fxStampedAt" IS NOT NULL)'
      )
      .execute();
    return (result.affected ?? 0) > 0;
  }

  /** See the port's JSDoc — TEST-FIXTURE-ONLY (#2855). */
  async stampPreRolloutEraForTesting(internalOrderId: string): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .update(OrderRecordOrmEntity)
      .set({ taxRateEra: 'pre-rollout' })
      .where('"internalOrderId" = :internalOrderId', { internalOrderId })
      .andWhere('"taxRateEra" IS DISTINCT FROM \'pre-rollout\'')
      .execute();
    return (result.affected ?? 0) > 0;
  }

  /**
   * Remaining mismatched population in scope, split by terminal marker
   * (#2468) — see the port's JSDoc for why the marker is the only evidence
   * available and what a run's failure detail may therefore claim.
   *
   * `COUNT(*)::int` for the same reason
   * {@link countStampedByReportingCurrency} needs it: node-postgres returns
   * `bigint` as a string, which would leak into the ledger row's `detail` as
   * concatenated text.
   */
  async countRemainingCurrencyMismatch(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<FxRestatementRemainingSummary> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .select('COUNT(*)::int', 'total')
      .addSelect(
        `COUNT(*) FILTER (WHERE rec."fxStampedAt" IS NOT NULL AND rec."reportingCurrency" IS NULL)::int`,
        'terminal_marked'
      )
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere(OrderRecordRepository.CURRENCY_MISMATCH_FRAGMENT, { currentReportingCurrency });

    this.applySalesAnalyticsScope(qb, filters);

    const raw = await qb.getRawOne<{ total: number | string; terminal_marked: number | string }>();
    const total = Number(raw?.total ?? 0);
    const terminalMarked = Number(raw?.terminal_marked ?? 0);
    return { total, terminalMarked, pending: total - terminalMarked };
  }

  /**
   * One keyset page for the `searchText` reindex pass (#3507 G03-14) — see the
   * port's JSDoc. `getRawMany` over three named columns rather than `getMany`:
   * the pass needs nothing else, and hydrating full entities would pull every
   * out-of-band column for a row it may not even rewrite (the #2826
   * `findNetExcludedOrderCandidatesPage` reasoning). Keyset on the text primary
   * key, never `OFFSET`, so a concurrent insert cannot shift a page boundary.
   */
  async findSearchTextReindexPage(
    afterInternalOrderId: string | null,
    limit: number
  ): Promise<OrderSearchTextReindexRow[]> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'internal_order_id')
      .addSelect('rec."orderSnapshot"', 'order_snapshot')
      .addSelect('rec."orderEdits"', 'order_edits')
      .addSelect('rec."searchText"', 'search_text')
      .orderBy('rec."internalOrderId"', 'ASC')
      .limit(limit);

    if (afterInternalOrderId !== null) {
      qb.where('rec."internalOrderId" > :afterInternalOrderId', { afterInternalOrderId });
    }

    const rows = await qb.getRawMany<{
      internal_order_id: string;
      order_snapshot: unknown;
      order_edits: unknown;
      search_text: string | null;
    }>();

    // #3542: the corpus is rebuilt from the EFFECTIVE order. A reindex over the
    // raw column would rewrite an edited order's text from the channel's address
    // and make the edited one unsearchable.
    return rows.map((row) => {
      const channel =
        typeof row.order_snapshot === 'object' && row.order_snapshot !== null
          ? (row.order_snapshot as Record<string, unknown>)
          : {};
      return {
        internalOrderId: row.internal_order_id,
        orderSnapshot: applyOrderEditsToSnapshot(channel, readOrderEdits(row.order_edits)),
        searchText: row.search_text ?? '',
      };
    });
  }

  /**
   * Retention candidates (#4178), see the port. The anchor is
   * `COALESCE(dispatchByAt, placedAt, createdAt)`: the ship-by deadline and the
   * placement both precede delivery, so a deletion counted from them is never
   * later than one counted from delivery. `createdAt` is a `timestamp` (no zone)
   * while the other two are `timestamptz`; reading it as UTC keeps the
   * expression IMMUTABLE so the partial index can be built on exactly this text.
   */
  async findBuyerDataRetentionCandidates(input: {
    sourceConnectionId: string;
    anchorBefore: Date;
    limit: number;
  }): Promise<OrderBuyerDataRetentionCandidate[]> {
    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'internal_order_id')
      .addSelect('rec."orderSnapshot"', 'order_snapshot')
      .where('rec."sourceConnectionId" = :sourceConnectionId', {
        sourceConnectionId: input.sourceConnectionId,
      })
      .andWhere('rec."buyerDataRedactedAt" IS NULL')
      // An order whose personal data a retention rule (#4289) or an erasure
      // already removed has nothing left to redact.
      .andWhere('rec."personalDataErasedAt" IS NULL')
      .andWhere(`${BUYER_DATA_RETENTION_ANCHOR_SQL} < :anchorBefore`, {
        anchorBefore: input.anchorBefore,
      })
      .orderBy(BUYER_DATA_RETENTION_ANCHOR_SQL, 'ASC')
      .addOrderBy('rec."internalOrderId"', 'ASC')
      .limit(input.limit)
      .getRawMany<{ internal_order_id: string; order_snapshot: unknown }>();

    return rows.map((row) => ({
      internalOrderId: row.internal_order_id,
      orderSnapshot:
        typeof row.order_snapshot === 'object' && row.order_snapshot !== null
          ? (row.order_snapshot as Record<string, unknown>)
          : {},
    }));
  }

  /**
   * One-shot buyer-data removal (#4178), see the port. `updatedAt` is assigned
   * to itself, as in `rewriteSearchText`: nothing about the order changed.
   */
  async redactBuyerData(redaction: OrderBuyerDataRedaction): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .update(OrderRecordOrmEntity)
      .set({
        orderSnapshot: () => 'CAST(:orderSnapshot AS jsonb)',
        searchText: redaction.searchText,
        buyerNote: null,
        // The note is gone, so the flag that drives the list badge and the
        // `hasBuyerNote` filter must say so, or the order claims a note nobody can read.
        hasBuyerNote: false,
        buyerTaxId: null,
        orderEdits: () => `CASE WHEN "orderEdits" ? 'address' THEN "orderEdits" - 'address' ELSE "orderEdits" END`,
        buyerDataRedactedAt: () => 'now()',
        // The same fact as an erasure: every guard keyed on `personalDataErasedAt`
        // (the upsert, the customer-projection write, the amendment diff) then
        // protects a redacted order as well, with no second definition to keep.
        personalDataErasedAt: () => 'now()',
        updatedAt: () => '"updatedAt"',
      })
      .setParameter('orderSnapshot', JSON.stringify(redaction.orderSnapshot))
      .where('"internalOrderId" = :internalOrderId', { internalOrderId: redaction.internalOrderId })
      .andWhere('"buyerDataRedactedAt" IS NULL')
      .andWhere('"personalDataErasedAt" IS NULL')
      .execute();
    return (result.affected ?? 0) > 0;
  }

  async isBuyerDataRedacted(internalOrderId: string): Promise<boolean> {
    const row = await this.repository
      .createQueryBuilder('rec')
      .select('rec."buyerDataRedactedAt"', 'redacted_at')
      .where('rec."internalOrderId" = :internalOrderId', { internalOrderId })
      .getRawOne<{ redacted_at: Date | null }>();
    return row !== undefined && row !== null && row.redacted_at !== null;
  }

  /**
   * Conditional per-row rewrite for the reindex pass (#3507 G03-14) — see the
   * port's JSDoc for the `expectedSearchText` guard. One statement per row,
   * not one `UPDATE ... FROM (VALUES ...)`: the query builder has no
   * parameterised form of the latter, and a page is bounded by the caller's
   * budget anyway.
   *
   * `updatedAt` is assigned to ITSELF on purpose. A query-builder `update()`
   * appends `"updatedAt" = CURRENT_TIMESTAMP` for an `@UpdateDateColumn`
   * unless the column is already in the SET list; naming it with its own value
   * is how this derived-data repair leaves the row's real timestamp alone.
   */
  async rewriteSearchText(rewrites: readonly OrderSearchTextRewrite[]): Promise<number> {
    let rewritten = 0;
    for (const rewrite of rewrites) {
      const result = await this.repository
        .createQueryBuilder()
        .update(OrderRecordOrmEntity)
        .set({ searchText: rewrite.searchText, updatedAt: () => '"updatedAt"' })
        .where('"internalOrderId" = :internalOrderId', {
          internalOrderId: rewrite.internalOrderId,
        })
        .andWhere('"searchText" = :expectedSearchText', {
          expectedSearchText: rewrite.expectedSearchText,
        })
        .execute();
      rewritten += result.affected ?? 0;
    }
    return rewritten;
  }

  /**
   * Data Coverage tax A/B/C detector's base population, ONE BOUNDED PAGE at
   * a time (#2465, re-bounded by #2834) — see the port's JSDoc for the
   * predicate rationale and the keyset-pagination contract. Mirrors
   * `getDailyOrderAggregates`'s `netExcludedAndNotCancelled` fragment
   * EXACTLY (non-cancelled, current-era stamped, `NOT` net-eligible) so the
   * sum of every page's `items.length` is always the same figure as
   * `netExcludedCount` for the identical filters/currency.
   *
   * Reads only the four columns {@link NetExcludedOrderCandidate} needs via
   * `getRawMany`, not `getMany` (#2826) — the full `OrderRecordOrmEntity`
   * additionally carries `orderSnapshot` (an arbitrary-size JSONB column)
   * that this classification pass never reads.
   *
   * Fetches `limit + 1` rows rather than issuing a separate `COUNT(*)` to
   * decide whether another page follows — the standard "peek one extra row"
   * keyset-pagination idiom. `nextCursor` is derived from the LAST row of
   * the page actually returned (never the peeked extra row, which is
   * trimmed off before mapping).
   */
  async findNetExcludedOrderCandidatesPage(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    includeBackfilledPreRollout = false,
    cursor: NetExcludedOrderCandidateCursor | null = null,
    limit: number = NET_EXCLUDED_CANDIDATE_PAGE_SIZE
  ): Promise<NetExcludedOrderCandidatePage> {
    const { netEligible } = this.buildNetSalesOrderFragments(includeBackfilledPreRollout);
    const netExcludedAndNotCancelled = `rec."cancelledAt" IS NULL AND rec."reportingCurrency" = :currentReportingCurrency AND NOT ${netEligible}`;

    const qb = this.repository
      .createQueryBuilder('rec')
      .select('rec."internalOrderId"', 'internal_order_id')
      .addSelect('rec."sourceConnectionId"', 'source_connection_id')
      .addSelect('rec."placedAt"', 'placed_at')
      .addSelect('rec."taxRateEra"', 'tax_rate_era')
      .andWhere(netExcludedAndNotCancelled, { currentReportingCurrency })
      .orderBy('rec."placedAt"', 'DESC')
      .addOrderBy('rec."internalOrderId"', 'DESC')
      .take(limit + 1);

    this.applySalesAnalyticsScope(qb, filters);

    if (cursor) {
      qb.andWhere(
        '(rec."placedAt" < :cursorPlacedAt OR (rec."placedAt" = :cursorPlacedAt AND rec."internalOrderId" < :cursorInternalOrderId))',
        { cursorPlacedAt: cursor.placedAt, cursorInternalOrderId: cursor.internalOrderId }
      );
    }

    const rows = await qb.getRawMany<{
      internal_order_id: string;
      source_connection_id: string;
      placed_at: Date;
      tax_rate_era: string | null;
    }>();

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const items = page.map((row) => ({
      internalOrderId: row.internal_order_id,
      sourceConnectionId: row.source_connection_id,
      placedAt: row.placed_at,
      taxRateEra: row.tax_rate_era,
    }));

    const lastRow = page.at(-1);
    const nextCursor: NetExcludedOrderCandidateCursor | null =
      hasMore && lastRow
        ? { placedAt: lastRow.placed_at, internalOrderId: lastRow.internal_order_id }
        : null;

    return { items, nextCursor };
  }

  /**
   * Data Coverage `'product-matching'` category drill-down (#2466) — see
   * the port's JSDoc. Same `source_deleted` / `awaiting_mapping` predicate
   * {@link countByHealth} sums, filtered via {@link OrderHealthSummaryFilters}
   * (`createdAt`-scoped, matching every other health-bucket read in this
   * class) rather than the `placedAt`-scoped `SalesAnalyticsFilters`, since
   * a matched row never carries a resolved `placedAt` (#1985).
   */
  async findProductMatchingErrorOrders(
    filters: OrderHealthSummaryFilters,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedProductMatchingErrorOrders> {
    const isProductMatchingError = `(${OrderRecordRepository.IS_SOURCE_DELETED} OR ${OrderRecordRepository.IS_MAPPING})`;

    const qb = this.repository
      .createQueryBuilder('rec')
      .andWhere(isProductMatchingError)
      .orderBy('rec."createdAt"', 'DESC')
      .take(pagination.limit)
      .skip(pagination.offset);

    if (filters.sourceConnectionId) {
      qb.andWhere('rec.sourceConnectionId = :sourceConnectionId', {
        sourceConnectionId: filters.sourceConnectionId,
      });
    }
    if (filters.customerId) {
      qb.andWhere('rec.customerId = :customerId', { customerId: filters.customerId });
    }
    if (filters.createdFrom) {
      qb.andWhere('rec.createdAt >= :createdFrom', { createdFrom: filters.createdFrom });
    }
    if (filters.createdTo) {
      qb.andWhere('rec.createdAt <= :createdTo', { createdTo: filters.createdTo });
    }

    const [entities, total] = await qb.getManyAndCount();

    return {
      items: entities.map((entity) => ({
        internalOrderId: entity.internalOrderId,
        sourceConnectionId: entity.sourceConnectionId,
        recordStatus: entity.recordStatus as 'awaiting_mapping' | 'source_deleted',
        mappingFailureReason: entity.mappingFailureReason,
        createdAt: entity.createdAt,
        // Always null — see `ProductMatchingErrorOrderRow.productId`'s doc
        // comment (#2799) for why this category can never resolve one.
        productId: null,
        variantId: null,
      })),
      total,
    };
  }

  /**
   * The stamped order's own FX multiplier, with a zero `totalAmount` read as a
   * ZERO-valued order rather than an unknown one (#2668 review, finding 3).
   *
   * `reportingTotalAmount / NULLIF(totalAmount, 0)` is NULL for a fully
   * discounted order. Inside `SUM(...)` that is harmless — a NULL term is
   * skipped, so the order contributes 0 to `revenue`, exactly what a buyer who
   * paid nothing should contribute — but `PERCENTILE_CONT` ignores NULLs
   * ENTIRELY, so the same order silently left the median's ordered set while
   * still counting in `orderCount` and in the Number-of-Orders card. That is
   * precisely the cohort divergence #2894 was raised to close, reintroduced on
   * one axis: `applySalesAnalyticsScope` requires `totalAmount IS NOT NULL`
   * and deliberately not `<> 0`, so such an order IS in scope.
   *
   * Coalescing to `0` makes the median agree with what `revenue` (and
   * therefore AOV) already does with the row, so the two figures describe one
   * population. The `SUM` call sites are left as they are: adding `0` and
   * skipping a NULL are the same number there, and rewriting them would change
   * no result while making the arithmetic harder to read.
   */
  private zeroSafeFxMultiplierSql(): string {
    return `COALESCE(rec."reportingTotalAmount" / NULLIF(rec."totalAmount", 0), 0)`;
  }

  /**
   * Headline median order value via `PERCENTILE_CONT` (#1987) — always
   * excludes cancelled orders, unlike {@link getDailyOrderAggregates} (which
   * reports them in a separate column rather than omitting them). `null`
   * when no row matches (an empty ordered-set aggregate).
   *
   * Currency correctness (#1987 review notes): restricted to
   * `reportingCurrency = currentReportingCurrency` — the same current-era
   * stamped subset {@link getDailyOrderAggregates} uses for `revenue`, so
   * the headline median stays comparable with the headline revenue/AOV
   * figures rather than mixing a native-currency or prior-era distribution
   * into the current one.
   *
   * Basis correctness (#2906): computed over the SAME gross, shipping-EXCLUDED
   * per-order merchandise amount `revenue`/`averageOrderValue` use — see
   * {@link buildGrossRevenueOrderAmountSql} — converted via the order's own
   * already-stamped FX multiplier, exactly as `getDailyOrderAggregates`'s
   * `revenue` column does. Previously ran `PERCENTILE_CONT` directly over
   * `reportingTotalAmount`, the shipping-INCLUSIVE order total, which
   * contradicted AOV/Revenue's merchandise-only basis and reported an
   * inflated median whenever orders carried non-zero shipping.
   */
  async getMedianOrderValue(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<number | null> {
    const grossRevenueOrderAmount = this.buildGrossRevenueOrderAmountSql();

    const qb = this.repository
      .createQueryBuilder('rec')
      .select(
        `PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (${grossRevenueOrderAmount}) * ${this.zeroSafeFxMultiplierSql()})`,
        'median'
      )
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere('rec."reportingCurrency" = :currentReportingCurrency', {
        currentReportingCurrency,
      });

    this.applySalesAnalyticsScope(qb, filters);

    const raw = await qb.getRawOne<{ median: string | null }>();
    return raw?.median != null ? Number(raw.median) : null;
  }

  /**
   * VAT-exclusive counterpart of {@link getMedianOrderValue} — same scope,
   * additionally restricted to net-sales-eligible orders (see
   * {@link buildNetSalesOrderFragments}). `null` on an empty ordered-set,
   * same convention as the gross median.
   */
  async getNetMedianOrderValue(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    includeBackfilledPreRollout = false
  ): Promise<number | null> {
    const { netEligible, netOrderAmount } = this.buildNetSalesOrderFragments(
      includeBackfilledPreRollout
    );

    const qb = this.repository
      .createQueryBuilder('rec')
      .select(
        `PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (${netOrderAmount}) * ${this.zeroSafeFxMultiplierSql()})`,
        'median'
      )
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere('rec."reportingCurrency" = :currentReportingCurrency', { currentReportingCurrency })
      .andWhere(netEligible);

    this.applySalesAnalyticsScope(qb, filters);

    const raw = await qb.getRawOne<{ median: string | null }>();
    return raw?.median != null ? Number(raw.median) : null;
  }

  /**
   * Shared SQL fragments for net-sales (VAT-exclusive) order eligibility
   * (net-sales tax-rate epic) — an order counts toward a net figure only
   * when it is not pre-rollout history (ADR-063 § Consequences) AND carries
   * at least one line AND, for gross-priced orders, every line resolves to a
   * known tax-rate fraction via {@link resolveNetSalesTaxRate}. Net-priced
   * (`taxTreatment = 'exclusive'`) orders need no resolvable rate — unit
   * prices are already VAT-exclusive (#2440). Expressed as correlated
   * subqueries rather than a JOIN to `order_line_items`: joining would
   * multiply the caller's row cardinality (one row per order-line instead of
   * one per order), corrupting every `COUNT(*)`/`SUM` aggregate grouped at
   * the order level.
   *
   * `includeBackfilledPreRollout` (#2469) is threaded straight through to the
   * era half of the predicate — see `netSalesEraEligibleSql`. Deliberately a
   * PARAMETER of this helper rather than a field on the repository: the flag is
   * a per-request operator preference, and holding it as instance state would
   * make one request's setting leak into a concurrent one on the same
   * (singleton-scoped) repository.
   */
  private buildNetSalesOrderFragments(includeBackfilledPreRollout: boolean): {
    netEligible: string;
    netOrderAmount: string;
  } {
    const netEligible = netSalesOrderNetEligibleSql(
      'rec."internalOrderId"',
      'net_li',
      'rec."taxTreatment"',
      includeBackfilledPreRollout
    );
    const lineNetAmount = netSalesLineNetAmountSql(
      'net_li."unitPrice"',
      'net_li."quantity"',
      'net_li."taxRate"',
      'rec."taxTreatment"'
    );
    const netOrderAmount = `(
      SELECT COALESCE(SUM(${lineNetAmount}), 0)
      FROM order_line_items net_li
      WHERE net_li."orderRecordId" = rec."internalOrderId"
    )`;
    return { netEligible, netOrderAmount };
  }

  /**
   * GMV/revenue (#2892) scalar subquery: the order's gross, shipping-excluded
   * merchandise value in its NATIVE currency, summed from `order_line_items`
   * via {@link grossRevenueLineAmountSql}. Deliberately a scalar subquery
   * rather than a join, for the same reason `buildNetSalesOrderFragments`
   * uses one — joining `order_line_items` at the order-grain SELECT would
   * multiply row cardinality and corrupt every `COUNT(*)`/`SUM` aggregate
   * grouped at the order level.
   *
   * Unlike Net Sales, there is no eligibility gate here: revenue does not
   * exclude an order for lacking a resolvable tax rate (see
   * {@link grossRevenueLineAmountSql}'s per-line fallback).
   *
   * **A `'ready'` order with NO line items contributes 0 to GMV while still
   * counting in `orderCount`, and nothing reports it** (#2668 review,
   * IMPORTANT 2). The earlier wording here asserted that every `'ready'`
   * order carries line items; that is not guaranteed —
   * `projectOrderLineItems` explicitly "returns `[]` for an order with no
   * items (never throws)", so `COALESCE(SUM(...), 0)` over an empty set is a
   * real reachable state. Pre-#2892 such an order contributed its
   * `reportingTotalAmount`; it now deflates both GMV and AOV silently.
   *
   * This is a DECISION, not an oversight, and it is deliberately asymmetric
   * with Net Sales: `netSalesOrderNetEligibleSql` requires
   * `EXISTS (SELECT 1 FROM order_line_items ...)` and reports the order via
   * `netExcludedCount` / `netExcludedValue`, so on the net axis the operator
   * sees it. GMV has no per-order exclusion category at all, and inventing
   * one for this row alone would put a second, differently-shaped exclusion
   * vocabulary on the gross axis for a state that is pathological rather
   * than routine (an order whose source reported no lines is an ingestion
   * defect, not a tax-coverage gap). The exposure is UNBOUNDED per order —
   * the whole order's value vanishes, unlike one line's unresolvable rate,
   * which is bounded by that line — so it is stated here rather than left to
   * be discovered, and pinned by a fixture in
   * `apps/api/test/integration/sales-analytics-aggregates.int-spec.ts` so
   * the behaviour cannot change without a test changing with it. Surfacing
   * it as a reported `noLineItemsCount` on the gross axis is the follow-up.
   */
  private buildGrossRevenueOrderAmountSql(): string {
    const grossLineAmount = grossRevenueLineAmountSql(
      'rev_li."unitPrice"',
      'rev_li."quantity"',
      'rev_li."taxRate"',
      'rec."taxTreatment"'
    );
    return `(
      SELECT COALESCE(SUM(${grossLineAmount}), 0)
      FROM order_line_items rev_li
      WHERE rev_li."orderRecordId" = rec."internalOrderId"
    )`;
  }

  /**
   * Shared scope predicate for the #1987 sales-analytics reads: only
   * `'ready'` records with a resolvable `placedAt`/`totalAmount`, within
   * `[filters.from, filters.to)`, optionally narrowed to one connection.
   */
  private applySalesAnalyticsScope(
    qb: SelectQueryBuilder<OrderRecordOrmEntity>,
    filters: SalesAnalyticsFilters
  ): void {
    // #4289: an order hidden by buyer-data retention is out of every sum, summary
    // and KPI - the same scope the order list applies (hiddenScopePredicate).
    qb.andWhere(OrderRecordRepository.hiddenScopePredicate(false))
      .andWhere(`rec."recordStatus" = 'ready'`)
      .andWhere('rec."placedAt" IS NOT NULL')
      .andWhere('rec."totalAmount" IS NOT NULL')
      .andWhere('rec."placedAt" >= :salesFrom', { salesFrom: filters.from })
      .andWhere('rec."placedAt" < :salesTo', { salesTo: filters.to });

    if (filters.sourceConnectionId) {
      qb.andWhere('rec.sourceConnectionId = :salesConnectionId', {
        salesConnectionId: filters.sourceConnectionId,
      });
    }
  }

  /**
   * #4025 - the `hasBuyerNote: true` list filter and `countByHealth.hasBuyerNote`
   * read this ONE predicate (`recordStatus = 'ready'` per #3538 N-20), so the
   * count and the rows it reveals cannot disagree.
   */
  private static readonly HAS_ACTIONABLE_BUYER_NOTE = `rec."hasBuyerNote" = true AND rec."recordStatus" = 'ready'`;

  /** #3608 - the `hasUnreadBuyerMessages: true` filter and its summary count share this predicate. */
  private static readonly HAS_UNREAD_BUYER_MESSAGES = `rec."unreadBuyerMessages" > 0`;
  /**
   * #4025 - the `dueBefore` list filter (#927) and `countByHealth.dueWithin24h`
   * read this ONE predicate; the caller binds `:dueBefore`.
   */
  private static readonly DUE_BEFORE = `rec."dispatchByAt" IS NOT NULL AND rec."dispatchByAt" <= :dueBefore`;

  /**
   * Constant SQL fragments shared by `applyHealthFilter` and `countByHealth`
   * (no user input). `HAS_*` use `@>` containment — matches when `syncStatus[]`
   * contains an entry with the given status; `IS_SOURCE_DELETED` keys the
   * highest-precedence bucket, `IS_MAPPING` the second. The three
   * non-mapping/non-deleted buckets gate on `NOT_MAPPING_OR_DELETED` (residual
   * form) rather than `recordStatus = 'ready'`, so the five buckets remain a
   * complete partition for ANY `recordStatus` value — adding a further status
   * later can't silently leave rows uncounted. This mirrors the FE
   * `deriveOrderHealth` precedence (source_deleted → mapping → failed → synced
   * → else) exactly.
   */
  private static readonly IS_SOURCE_DELETED = `rec."recordStatus" = 'source_deleted'`;
  private static readonly IS_MAPPING = `rec."recordStatus" = 'awaiting_mapping'`;
  private static readonly NOT_MAPPING_OR_DELETED = `NOT (${OrderRecordRepository.IS_MAPPING}) AND NOT (${OrderRecordRepository.IS_SOURCE_DELETED})`;
  private static readonly HAS_FAILED = `rec."syncStatus" @> '[{"status":"failed"}]'::jsonb`;
  private static readonly HAS_SYNCED = `rec."syncStatus" @> '[{"status":"synced"}]'::jsonb`;
  /**
   * `'a', 'b'` for a SQL `IN (...)` over a core value array. The values are
   * compile-time constants (status / reason literals), never user input, so
   * inlining them keeps the predicates parameter-free (ADR-036). A single quote
   * is still doubled, so a future value containing one cannot end the literal.
   */
  private static sqlInList(values: readonly string[]): string {
    return values.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ');
  }
  /**
   * #3482 — the order has a live pack-bench work: OpenLinker handles it itself.
   *
   * A RAW TABLE NAME on purpose — ADR-036's sanctioned escape hatch for a
   * cross-context read that a filter / count needs (`fulfillment_works` belongs
   * to the `fulfillment` context, and its ORM entity must not be imported into
   * `orders`). Read-only and parameter-free. Depends on `fulfillment_works`
   * columns `orderId` (leads `IDX_fulfillment_works_grouping`, so this is an
   * index lookup) and `status`. "Live" is `PackingFlowFulfillmentWorkStatusValues`,
   * the same list `stageOfFulfillmentWork` is pinned to, so this agrees with the
   * row's `handledInOpenLinker` field status by status (an unknown status is out
   * on both sides).
   */
  private static readonly IS_HANDLED_IN_OPENLINKER =
    `EXISTS (SELECT 1 FROM "fulfillment_works" fw WHERE fw."orderId" = rec."internalOrderId" ` +
    `AND fw."status" IN (${OrderRecordRepository.sqlInList(PackingFlowFulfillmentWorkStatusValues)}))`;
  private static readonly NO_DESTINATION_CONFIGURED: DestinationRoutingBlockReason =
    'no-destination-configured';
  private static readonly HAS_NO_DESTINATION_CONFIGURED = `rec."destinationRoutingBlockReason" IS NOT DISTINCT FROM ${OrderRecordRepository.sqlInList([OrderRecordRepository.NO_DESTINATION_CONFIGURED])}`;
  /**
   * The `synced` side of the health partition (#3482, #4578).
   *
   * A destination row synced, OR an order that has SHIPPED and has no copy to
   * wait for: OpenLinker handles it itself (#3482), or there is no other
   * connection to copy it to (`no-destination-configured`, #3959). Such an order
   * has no `syncStatus` row. It is `awaiting_dispatch` until it ships, and only
   * shipping moves it to `synced`. One of the two conditions is required: an
   * order whose destination is only switched off, or that a router sent nowhere,
   * stays `awaiting_dispatch`. Twin of the FE `deriveOrderHealth` - change both,
   * and both are pinned to `ORDER_HEALTH_FIXTURES` (`order-health.fixtures.ts`).
   *
   * The reason test uses `IS NOT DISTINCT FROM` because the column is NULL on
   * most rows: `NULL = '...'` is NULL, and a NULL here drops the order out of
   * BOTH `synced` and `NOT (...)`, the same hole the `COALESCE` below closes.
   *
   * `fulfillmentState` is NULLABLE and stays `NULL` until the first shipment
   * mutation, which is exactly the state of an order sitting on the bench. Read
   * bare, `TRUE AND NULL IN (...)` is `NULL`, so the order was neither `synced`
   * nor (through `NOT (...)`) `awaiting_dispatch` and counted in no bucket at all -
   * the partition stopped summing to the total. `COALESCE(..., 'not-shipped')` is
   * the same reading `LIFECYCLE_FULFILLMENT` applies, and is what makes the NULL
   * case fall into the residual bucket where the FE row already shows it.
   */
  private static readonly IS_SYNCED_HEALTH =
    `(${OrderRecordRepository.HAS_SYNCED} OR ((${OrderRecordRepository.IS_HANDLED_IN_OPENLINKER} ` +
    `OR ${OrderRecordRepository.HAS_NO_DESTINATION_CONFIGURED}) ` +
    `AND COALESCE(rec."fulfillmentState", 'not-shipped') IN ('dispatched', 'delivered')))`;
  /**
   * #3482 — a live pack-bench work whose box is not shut: To pack or Packing.
   * ADR-036 raw read as above; also depends on `parcelClosedAt`. The statuses are
   * `UnpackedFulfillmentWorkStatusValues` (the packing flow minus `closed`, which
   * is packed), pinned to `stageOfFulfillmentWork` like the list above.
   */
  private static readonly IS_ON_PACK_BENCH =
    `EXISTS (SELECT 1 FROM "fulfillment_works" fw WHERE fw."orderId" = rec."internalOrderId" ` +
    `AND fw."status" IN (${OrderRecordRepository.sqlInList(UnpackedFulfillmentWorkStatusValues)}) ` +
    `AND fw."parcelClosedAt" IS NULL)`;
  /**
   * #3482 — held as "waiting in OpenLinker". The positive arm is the bare
   * `IN (...)`; only the negation needs `COALESCE`, for the reason
   * `NOT_DESTINATION_ROUTING_BLOCKED` documents (`NOT (NULL IN ...)` drops rows).
   */
  private static readonly WAITING_IN_OPENLINKER_IN_LIST = OrderRecordRepository.sqlInList(
    WaitingFulfillmentBlockReasonValues
  );
  private static readonly IS_WAITING_IN_OPENLINKER = `rec."fulfillmentBlockReason" IN (${OrderRecordRepository.WAITING_IN_OPENLINKER_IN_LIST})`;
  private static readonly NOT_WAITING_IN_OPENLINKER = `COALESCE(rec."fulfillmentBlockReason", '') NOT IN (${OrderRecordRepository.WAITING_IN_OPENLINKER_IN_LIST})`;
  /**
   * #2100 — NOT part of the health partition. Deliberately kept out of the
   * `IS_*` bucket set above so it can never be pasted into `applyHealthFilter`
   * or `countByHealth`'s FILTER clauses by mistake: an invoicing block is
   * orthogonal to sync health and is counted alongside the five, never among
   * them. Uses the indexed `salesDocumentBlockReason` column.
   *
   * An explicit IN-list of ATTENTION-WORTHY reasons rather than `IS NOT NULL`
   * (#2100 review), which fixes two problems at once:
   *
   * - `'trigger-model-manual'` is excluded. It is `parseTriggerModel`'s default,
   *   so on a manual install every uninvoiced order carries it — `IS NOT NULL`
   *   would put a red "Invoicing blocked 4,312" on a perfectly healthy install.
   *   The per-order badge still renders manual, neutral; it is just never
   *   aggregated or filtered on.
   * - A reason string this build does not recognise (written by a newer release,
   *   then rolled back) no longer matches. `toDomain` already coerces such a value
   *   to `null` on read, so `IS NOT NULL` counted rows that then rendered no badge
   *   anywhere — a count with no reachable explanation.
   *
   * Built from `SalesDocumentAttentionReasonValues`, so a reason added to ADR-041's
   * union is attention-worthy by default. Literal-only (no user input) — the values
   * are compile-time constants, never request data.
   *
   * `COALESCE(…, '')` is NOT cosmetic — it is what makes the NEGATION total.
   * `NULL IN (…)` evaluates to NULL, so `NOT (NULL IN (…))` is NULL and `WHERE`
   * DROPS the row: a bare IN-list made `salesDocumentBlocked=false` return zero
   * orders on an install where nothing is blocked, instead of all of them. The old
   * `IS NOT NULL` predicate was NULL-safe by construction and hid this trap when
   * the IN-list replaced it. Coalescing to the empty string (never a valid reason)
   * keeps both directions two-valued.
   */
  /**
   * A line where the shop and the channel named DIFFERENT rates (#2254).
   *
   * `taxRateChannel` is written on a line only when the two disagreed, so its
   * mere presence is the conflict - no comparison is needed here, and none is
   * possible in SQL against a jsonb array without a lateral join.
   *
   * Deliberately NOT part of the block predicate: a conflict does not stop the
   * invoice, so folding it in would both double-count it inside
   * `salesDocumentBlocked` and route its badge through a resolver that
   * suppresses itself whenever an invoice exists (epic F1).
   */
  private static readonly HAS_TAX_RATE_CONFLICT = `jsonb_path_exists(rec."orderSnapshot", '$.items[*].taxRateChannel')`;

  /**
   * "Carries a gift" (#3940): a channel/shop line flagged `gift` in the persisted
   * snapshot, or any overlay-added line (gifts are the only added lines).
   */
  private static readonly HAS_GIFT =
    `(COALESCE(jsonb_path_exists(rec."orderSnapshot", '$.items[*] ? (@.gift != null)'), false) OR ` +
    // `orderEdits` is NULL on an order nobody edited; a NULL here would make the
    // negated filter drop that order instead of keeping it.
    `COALESCE(jsonb_path_exists(rec."orderEdits", '$.addedLines.*'), false))`;

  /**
   * "Carries a bundle" (#3935): the order froze at least one bundle definition
   * into `lineExpansion` at ingestion. Same signal the gift report's bundle scope reads.
   */
  private static readonly HAS_BUNDLE = `rec."lineExpansion" IS NOT NULL`;

  /** "Shop rejected the gift" (#3935): a gift order whose destination sync failed. */
  private static readonly GIFT_SHOP_REJECTED = `(${OrderRecordRepository.HAS_GIFT} AND rec."syncStatus" @> '[{"status":"failed"}]'::jsonb)`;

  private static readonly IS_SALES_DOCUMENT_BLOCKED =
    OrderRecordRepository.buildSalesDocumentBlockedPredicate();

  /**
   * The counted/filtered "this order is blocked" predicate.
   *
   * Two clauses, and the second one is the #3365 review fix.
   * `'unresolved-routing'` is attention-worthy as a GATE reason and stays in
   * `SalesDocumentAttentionReasonValues` - `'ambiguous-connection-no-primary'`
   * is a real misconfiguration. But it is also the gate reason for
   * `'no-connection-declares-document-kind'`, which fires exactly when NO
   * connection declares `config.salesDocument.documentKind` - the state every
   * install is in until an operator opts into routing, since #2156 deliberately
   * never back-fills that key. Counting it put a red "Invoicing blocked N" on a
   * healthy install, the same defect `'trigger-model-manual'` is already
   * excluded for.
   *
   * The whole thing is BRACKETED because it composes into `NOT (...)` and into
   * callers that may add their own `OR` group, and an unbracketed `a AND b`
   * beside an `OR` re-associates into a different question (#2320's lesson, one
   * table over).
   *
   * The second clause is OMITTED rather than emitted empty when the exclusion
   * list is: `NOT IN ()` is a Postgres PARSE error, which would take down the
   * orders list, the summary aggregate and the filter chip together rather than
   * merely counting wrong.
   */
  private static buildSalesDocumentBlockedPredicate(): string {
    const counted = `COALESCE(rec."salesDocumentBlockReason", '') IN (${SalesDocumentAttentionReasonValues.map(
      (reason) => `'${reason}'`
    ).join(', ')})`;

    if (SalesDocumentUncountedUnresolvedReasonValues.length === 0) {
      return `(${counted})`;
    }

    const excluded = `COALESCE(rec."salesDocumentUnresolvedReason", '') NOT IN (${SalesDocumentUncountedUnresolvedReasonValues.map(
      (reason) => `'${reason}'`
    ).join(', ')})`;

    return `(${counted} AND ${excluded})`;
  }

  /**
   * Did a routing decision narrow this order's fan-out in a way that needs
   * attention (#2703 / #2704)?
   *
   * An explicit IN-list over the COUNTED subset, never `IS NOT NULL` — the
   * vocabulary's `'routed-to-no-destination'` is a working router making a
   * decision, and counting it would put a permanent red badge on an install that
   * legitimately routes some orders nowhere (the #2100 `trigger-model-manual`
   * trap). It follows that a reason written by a newer release and rolled back is
   * not counted either, since it cannot match the list.
   *
   * Two predicates, not one, and the split is what keeps the partial index
   * `IDX_order_records_destinationRoutingBlockReason` usable. The POSITIVE form
   * is the bare `reason IN (…)`: `NULL IN (…)` is NULL and `WHERE` drops the row,
   * which is exactly the wanted answer for `blocked = true`, and an unwrapped
   * column is an indexable qual the planner can match against the partial index.
   * Only the NEGATION needs `COALESCE(…, '')`: `NOT (NULL IN (…))` is NULL and
   * would DROP every unblocked row, so `destinationRoutingBlocked=false` would
   * return ZERO orders on an install where nothing is blocked instead of all of
   * them. The empty string is never a valid reason, so both directions stay
   * two-valued. Wrapping the column in `COALESCE` for the positive arm too would
   * leave no indexable qual and make the index dead for its stated purpose.
   *
   * `static readonly` constants rather than a per-call build, which is also what
   * keeps `countMany` pure for `order-record.repository.predicate-parity.spec.ts`.
   */
  private static readonly DESTINATION_ROUTING_ATTENTION_IN_LIST =
    DestinationRoutingAttentionReasonValues.map((reason) => `'${reason}'`).join(', ');

  private static readonly IS_DESTINATION_ROUTING_BLOCKED = `rec."destinationRoutingBlockReason" IN (${OrderRecordRepository.DESTINATION_ROUTING_ATTENTION_IN_LIST})`;

  private static readonly NOT_DESTINATION_ROUTING_BLOCKED = `COALESCE(rec."destinationRoutingBlockReason", '') NOT IN (${OrderRecordRepository.DESTINATION_ROUTING_ATTENTION_IN_LIST})`;

  /**
   * Does this order carry at least one COUNTED OMS inert state (#2352)?
   *
   * Like {@link IS_SALES_DOCUMENT_BLOCKED} this is an explicit list of
   * attention-worthy reasons rather than "the column is not empty", for the same
   * two reasons: a routine state must never be counted, and a reason string
   * written by a newer release and then rolled back must not contribute a number
   * with no reachable explanation (`readAuthorityAttentionEntries` already drops
   * such an entry on read, so `jsonb_array_length(…) > 0` would count rows that
   * then render no badge anywhere — spec §4.4 S2-5).
   *
   * Built from `AuthorityAttentionCountedReasonValues` at class-definition time,
   * so a state added to the union is attention-worthy by default and opting one
   * out is a deliberate edit in the leaf. Literal-only — the values are
   * compile-time constants, never request data.
   *
   * `jsonb_path_exists` (the `HAS_TAX_RATE_CONFLICT` precedent) rather than an
   * `IN` over an unnested column: the negation is then TOTAL by construction on
   * a NULL column, which is the trap `IS_SALES_DOCUMENT_BLOCKED` needs its
   * `COALESCE(…, '')` for — `jsonb_path_exists(NULL, …)` yields NULL, so the
   * column is coalesced to an empty array before the test rather than after.
   */
  /** #3963 - a shop still shows the order unpaid and OpenLinker gave up. */
  private static readonly HAS_PAYMENT_NOT_SENT = `rec."paymentWritebackProblem" = true`;

  private static readonly HAS_OMS_ATTENTION =
    AuthorityAttentionCountedReasonValues.length === 0
      ? // An empty counted set means nothing is attention-worthy, so the honest
        // predicate is `false`. Unreachable today (all eight members are
        // `counted: true`), but interpolating an empty array yields the
        // jsonpath `$[*].reason ? ()`, which Postgres rejects at PARSE time —
        // taking down the orders list, the summary aggregate and
        // `countOrdersWithOmsAttention` together. `IS_SALES_DOCUMENT_BLOCKED`
        // already carries the `IN ()` guard for the same class of defect.
        'false'
      : `jsonb_path_exists(
    COALESCE(rec."omsAttention", '[]'::jsonb),
    '$[*].reason ? (${AuthorityAttentionCountedReasonValues.map(
      (reason) => `@ == "${reason}"`
    ).join(' || ')})'
  )`;

  /**
   * Per-row earliest **failed sync attempt** timestamp, read from the
   * append-only `syncAttempts` history rather than `rec."createdAt"` (the
   * record's creation time, not a failure time) — `getFailedSyncValueSummary`'s
   * `oldestFailedAt` promises "the oldest failure", so it must reflect when a
   * sync attempt actually failed.
   */
  private static readonly OLDEST_FAILED_ATTEMPT_AT_EXPR = `(
    SELECT MIN((attempt->>'attemptedAt')::timestamptz)
    FROM jsonb_array_elements(rec."syncAttempts") AS attempt
    WHERE attempt->>'status' = 'failed'
  )`;

  /** JSONB ORDER-BY expressions for the derived sortable columns (#944). */
  // Guarded with `jsonb_typeof(...) = 'number'` (mirrors ITEMS_EXPR) so a
  // malformed / non-numeric `totals.total` sorts as NULL rather than throwing on
  // the `::numeric` cast and failing the whole list query. The migration's
  // expression index uses the identical form so the planner can still use it.
  private static readonly TOTAL_EXPR =
    `CASE WHEN jsonb_typeof(rec."orderSnapshot"#>'{totals,total}') = 'number' ` +
    `THEN (rec."orderSnapshot"#>>'{totals,total}')::numeric END`;
  /**
   * The country routing evaluates on (#2518) - the DELIVERY address country,
   * the same field `toSalesDocumentOrderFacts` reads. `NULLIF(btrim(...), '')`
   * makes a blank indistinguishable from absent, so both are excluded rather
   * than one of them becoming a market with an empty name.
   *
   * Wrapped in `upper(...)` (#3176): a source's own country code is stored
   * verbatim in the snapshot and is never rewritten, so a lowercase `pl`
   * alongside `PL` would otherwise group as a SECOND market here - the same
   * scope `SalesDocumentRulesService.normaliseCountry` applies on the
   * configured side, so the two stay comparable without touching stored data.
   */
  private static readonly ROUTING_COUNTRY_EXPR = SALES_DOCUMENT_ROUTING_COUNTRY_SQL;

  /**
   * An order's payment identifier as a map key (#3774): the same trim +
   * lower-case `normalizeSourcePaymentMethodKey` applies, NULL when blank.
   */
  private static readonly PAYMENT_KEY_SQL = `NULLIF(lower(btrim(rec."orderSnapshot"->>'sourcePaymentMethod')), '')`;

  /**
   * An order a new payment-map entry may still fill (#3775), ONE predicate for
   * the waiting count and the fill itself. Ready only (an `awaiting_mapping`
   * row is re-read from the source, which applies the map then); never once a
   * live courier label or a sales document exists, because changing the
   * method under either would contradict a document already issued.
   */
  private static readonly PAYMENT_METHOD_FILLABLE_SQL = `(rec."recordStatus" = 'ready'
    AND (rec."paymentMethod" IS NULL OR rec."paymentMethod" = 'unknown')
    AND rec."cancelledAt" IS NULL
    AND COALESCE(rec."orderSnapshot"->>'status', '') NOT IN ('cancelled', 'refunded')
    AND NOT EXISTS (SELECT 1 FROM "shipments" ps WHERE ps."orderId" = rec."internalOrderId"
      AND ps."direction" = 'outbound' AND ps."status" NOT IN ('failed', 'cancelled'))
    AND NOT ${HAS_SALES_DOCUMENT_SQL})`;

  /** The order-check instant and keyset column (#4489). */
  private static readonly ORDER_CHECK_AT_EXPR = SALES_DOCUMENT_PLACED_AT_SQL;

  /**
   * Orders the order check can evaluate at all (#4489): a delivery country, a
   * total and a currency - what the routing facts need - and not hidden by
   * buyer-data retention.
   */
  private static readonly ORDER_CHECK_SCOPE_SQL = `(${OrderRecordRepository.ROUTING_COUNTRY_EXPR} IS NOT NULL AND rec."totalAmount" IS NOT NULL AND rec."currency" IS NOT NULL AND rec."hiddenAt" IS NULL)`;

  private static readonly CUSTOMER_EXPR = `lower(rec."orderSnapshot"#>>'{shippingAddress,lastName}')`;
  // Guarded so a malformed (non-array) `items` value sorts as NULL rather than
  // erroring the whole list query.
  private static readonly ITEMS_EXPR =
    `CASE WHEN jsonb_typeof(rec."orderSnapshot"->'items') = 'array' ` +
    `THEN jsonb_array_length(rec."orderSnapshot"->'items') END`;
  // Top-level `paymentStatus` string (#1713). Sorts alphabetically
  // (awaiting < cod < paid < refunded), NULLs last — good enough to group by
  // payment state; a semantic ordinal isn't warranted for the current vocabulary.
  private static readonly PAYMENT_EXPR = `rec."orderSnapshot"->>'paymentStatus'`;
  // Effective payment state for the `paymentStatus` filter (#4440): the
  // snapshot status, with cash on delivery folded in by the same rule as
  // `isCashOnDeliveryOrder` (status `cod` OR method `cash_on_delivery`). Served
  // by the expression index `IDX_order_records_payment_state`, which only
  // matches a query expression of the SAME shape: change this and the
  // migration's index together, or the count falls back to a seq scan.
  private static readonly PAYMENT_STATE_EXPR =
    `CASE WHEN rec."paymentMethod" = 'cash_on_delivery' ` +
    `OR (rec."orderSnapshot"->>'paymentStatus') = 'cod' ` +
    `THEN 'cod' ELSE (rec."orderSnapshot"->>'paymentStatus') END`;

  /**
   * Apply result ordering (#927/#944). `dispatchBy` is the list's triage
   * default (soonest ship-by first, NULLs last); the JSONB-derived keys back the
   * sortable table columns. `dir` overrides the per-key default direction when
   * the FE supplies one (a header click). Every branch adds a stable
   * `createdAt DESC` tiebreaker so equal sort keys keep a deterministic order,
   * and a final `internalOrderId ASC` tiebreak (#3316 review) makes the order
   * fully deterministic even when two rows also share `createdAt`.
   */
  private applySort(
    qb: SelectQueryBuilder<OrderRecordOrmEntity>,
    sort: OrderRecordSort | undefined,
    dir: OrderRecordSortDirection | undefined
  ): void {
    const d = (fallback: 'ASC' | 'DESC'): 'ASC' | 'DESC' =>
      dir === 'asc' ? 'ASC' : dir === 'desc' ? 'DESC' : fallback;
    switch (sort) {
      case 'placedAt':
        // #4025 - NULLS LAST in BOTH directions: a source that reports no
        // placement time must never put its orders on top of "newest first".
        // `IDX_order_records_placedAt_desc` matches the DESC form exactly.
        qb.orderBy('rec.placedAt', d('DESC'), 'NULLS LAST')
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'dispatchBy':
        qb.orderBy('rec.dispatchByAt', d('ASC'), 'NULLS LAST')
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'total':
        qb.orderBy(OrderRecordRepository.TOTAL_EXPR, d('DESC'), 'NULLS LAST')
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'items':
        qb.orderBy(OrderRecordRepository.ITEMS_EXPR, d('DESC'), 'NULLS LAST')
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'customer':
        qb.orderBy(OrderRecordRepository.CUSTOMER_EXPR, d('ASC'), 'NULLS LAST')
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'status':
        // Worst first, by the status the row shows (#4664).
        qb.setParameters(displayStatusParams(new Date()))
          .orderBy(ORDER_DISPLAY_URGENCY_SQL, d('ASC'))
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'fulfillment':
        qb.orderBy(OrderRecordRepository.FULFILLMENT_ORDINAL, d('ASC'))
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'payment':
        qb.orderBy(OrderRecordRepository.PAYMENT_EXPR, d('ASC'), 'NULLS LAST')
          .addOrderBy('rec.createdAt', 'DESC')
          .addOrderBy('rec.internalOrderId', 'ASC');
        return;
      case 'createdAt':
      default:
        // No-sort default stays createdAt DESC (unchanged for non-list callers),
        // with the same final tiebreak so this branch is deterministic too.
        qb.orderBy('rec.createdAt', d('DESC')).addOrderBy('rec.internalOrderId', 'ASC');
        return;
    }
  }

  /**
   * Narrow a `findMany` query to a single derived-health bucket (#929).
   * Encodes the canonical precedence from `OrderHealthValues`; `awaiting_dispatch`
   * is the residual (everything not mapping / failed / synced).
   */
  private applyHealthFilter(
    qb: SelectQueryBuilder<OrderRecordOrmEntity>,
    health: OrderHealth
  ): void {
    const notMappingOrDeleted = OrderRecordRepository.NOT_MAPPING_OR_DELETED;
    switch (health) {
      case 'source_deleted':
        qb.andWhere(OrderRecordRepository.IS_SOURCE_DELETED);
        break;
      case 'awaiting_mapping':
        qb.andWhere(
          `NOT (${OrderRecordRepository.IS_SOURCE_DELETED}) AND ${OrderRecordRepository.IS_MAPPING}`
        );
        break;
      case 'needs_attention':
        qb.andWhere(`${notMappingOrDeleted} AND ${OrderRecordRepository.HAS_FAILED}`);
        break;
      case 'synced':
        qb.andWhere(
          `${notMappingOrDeleted} AND NOT (${OrderRecordRepository.HAS_FAILED}) AND ${OrderRecordRepository.IS_SYNCED_HEALTH}`
        );
        break;
      case 'awaiting_dispatch':
        qb.andWhere(
          `${notMappingOrDeleted} AND NOT (${OrderRecordRepository.HAS_FAILED}) AND NOT (${OrderRecordRepository.IS_SYNCED_HEALTH})`
        );
        break;
    }
  }

  /**
   * "Not shipped" guard (#1108): an order carries SLA pressure only while it
   * hasn't shipped. NULL `fulfillmentState` ≡ `not-shipped`, so it counts as not
   * shipped. Shared by the SLA filter + the SLA summary so the badge, filter,
   * and KPI all agree.
   */
  private static readonly NOT_SHIPPED = `(rec."fulfillmentState" IS NULL OR rec."fulfillmentState" NOT IN ('dispatched','delivered'))`;

  /**
   * Still has to leave the building: {@link NOT_SHIPPED}, or an order that only
   * has a label (#4664). The rollup reads `dispatched` for a bought label, which
   * hid exactly the parcels still on the desk from the ship-by lists.
   *
   * For the ship-by lists and their counts only. The deadline automation keeps
   * {@link NOT_SHIPPED}: a rule on it may BUY a label, and an order here already
   * has one.
   */
  private static readonly STILL_TO_SHIP = `(${OrderRecordRepository.NOT_SHIPPED} OR (rec."fulfillmentState" = 'dispatched'
    AND EXISTS (SELECT 1 FROM shipments sl WHERE sl."orderId" = rec."internalOrderId" AND sl."direction" = 'outbound'
      AND sl."status" = 'generated' AND sl."supersededAt" IS NULL)
    AND NOT EXISTS (SELECT 1 FROM shipments sg WHERE sg."orderId" = rec."internalOrderId" AND sg."direction" = 'outbound'
      AND sg."status" IN ('dispatched', 'in-transit', 'delivered'))))`;

  /**
   * Fulfillment-rollup sort ordinal (#1108) — most-actionable first when
   * ascending: failed(0) < not-shipped(1) < dispatched(2) < delivered(3).
   * NULL ≡ not-shipped(1).
   */
  private static readonly FULFILLMENT_ORDINAL =
    `CASE rec."fulfillmentState" WHEN 'failed' THEN 0 WHEN 'dispatched' THEN 2 ` +
    `WHEN 'delivered' THEN 3 ELSE 1 END`;

  /**
   * Narrow a `findMany` query to a single fulfillment-rollup value (#1108).
   * `not-shipped` also matches NULL (the documented NULL≡not-shipped rule).
   */
  private applyFulfillmentFilter(
    qb: SelectQueryBuilder<OrderRecordOrmEntity>,
    state: FulfillmentRollupState
  ): void {
    if (state === 'not-shipped') {
      qb.andWhere(`(rec."fulfillmentState" IS NULL OR rec."fulfillmentState" = 'not-shipped')`);
      return;
    }
    qb.andWhere(`rec."fulfillmentState" = :fulfillmentState`, { fulfillmentState: state });
  }

  /**
   * Narrow a `findMany` query to a single SLA bucket (#1108). Encodes the
   * {@link SlaState} precedence against the repository's server `now`, incl. the
   * "cleared once shipped" guard — the SQL twin of `deriveSlaState`; keep both
   * in lockstep. NULL deadlines / shipped orders are `none`.
   */
  /**
   * One page of T4 `order.dispatch_deadline_near` candidates (#2360).
   *
   * "Still needs dispatching, and its deadline falls inside the window."
   * **Reuses `NOT_SHIPPED`** rather than spelling the predicate again: a second
   * definition of "still needs dispatching" would drift from the SLA buckets,
   * and the operator's SLA badge and their automation would then disagree about
   * the same order.
   *
   * Deliberately NOT filtered on `automation_trigger_firings`: that is an
   * `automation` table (a cross-context read-model join needing ADR-036
   * treatment), and the firing key is per RULE, a grain this query cannot see.
   * Dedup is the firing claim, so an already-fired pair is simply re-read and
   * loses its claim. Ordered by `dispatchByAt` so paging is stable.
   */
  async findDispatchDeadlineCandidates(
    connectionId: string,
    input: { windowEnd: Date; now: Date; limit: number; offset: number }
  ): Promise<OrderRecord[]> {
    const rows = await this.repository
      .createQueryBuilder('rec')
      .where('rec."sourceConnectionId" = :connectionId', { connectionId })
      .andWhere(OrderRecordRepository.NOT_SHIPPED)
      .andWhere('rec."dispatchByAt" IS NOT NULL')
      .andWhere('rec."dispatchByAt" > :now', { now: input.now })
      .andWhere('rec."dispatchByAt" <= :windowEnd', { windowEnd: input.windowEnd })
      .orderBy('rec."dispatchByAt"', 'ASC')
      .addOrderBy('rec."internalOrderId"', 'ASC')
      .skip(input.offset)
      .take(input.limit)
      .getMany();
    return rows.map((row) => this.toDomain(row));
  }

  private applySlaFilter(qb: SelectQueryBuilder<OrderRecordOrmEntity>, slaState: SlaState): void {
    const now = new Date();
    const riskCutoff = new Date(now.getTime() + SLA_AT_RISK_WINDOW_MS);
    const notShipped = OrderRecordRepository.STILL_TO_SHIP;
    switch (slaState) {
      case 'none':
        qb.andWhere(`(NOT ${notShipped}) OR rec."dispatchByAt" IS NULL`);
        break;
      case 'overdue':
        qb.andWhere(
          `${notShipped} AND rec."dispatchByAt" IS NOT NULL AND rec."dispatchByAt" <= :slaNow`,
          {
            slaNow: now,
          }
        );
        break;
      case 'at_risk':
        qb.andWhere(
          `${notShipped} AND rec."dispatchByAt" > :slaNow AND rec."dispatchByAt" <= :slaCutoff`,
          { slaNow: now, slaCutoff: riskCutoff }
        );
        break;
      case 'on_track':
        qb.andWhere(`${notShipped} AND rec."dispatchByAt" > :slaCutoff`, { slaCutoff: riskCutoff });
        break;
    }
  }

  /**
   * SLA-bucket count summary (#1108) for the list KPI strip — the SLA twin of
   * `countByHealth`. One aggregate query partitioning every in-scope record into
   * exactly one bucket via `COUNT(*) FILTER (...)`, encoding the same precedence
   * as `applySlaFilter` / `deriveSlaState`. `now` is the server clock.
   */
  async countBySla(filters: OrderHealthSummaryFilters): Promise<OrderSlaSummary> {
    // Per-query server clock. The list-row `slaState` (controller `toDto`) and
    // the `applySlaFilter` predicate each take their own `new Date()`, so a row
    // exactly on the at-risk boundary could bucket differently by milliseconds —
    // immaterial at the 24h window, and the same eventual-consistency posture as
    // the health summary. Thread a single `now` if exactness is ever required.
    const now = new Date();
    const riskCutoff = new Date(now.getTime() + SLA_AT_RISK_WINDOW_MS);
    const notShipped = OrderRecordRepository.STILL_TO_SHIP;
    const qb = this.repository
      .createQueryBuilder('rec')
      .select('COUNT(*)', 'total')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notShipped} AND rec."dispatchByAt" IS NOT NULL AND rec."dispatchByAt" <= :slaNow)`,
        'overdue'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notShipped} AND rec."dispatchByAt" > :slaNow AND rec."dispatchByAt" <= :slaCutoff)`,
        'at_risk'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notShipped} AND rec."dispatchByAt" > :slaCutoff)`,
        'on_track'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE (NOT ${notShipped}) OR rec."dispatchByAt" IS NULL)`,
        'none'
      )
      .setParameters({ slaNow: now, slaCutoff: riskCutoff });

    OrderRecordRepository.applySummaryScope(qb, filters);
    if (filters.cancelled !== undefined) {
      // #2306 — the summary twin of the `findMany` clause above; the two MUST stay
      // in lockstep, or the dispatch-risk page's bucket counts stop agreeing with
      // the rows it lists. A cancelled order that never shipped passes NOT_SHIPPED,
      // so without this scope its past deadline is counted `overdue`.
      qb.andWhere(filters.cancelled ? 'rec.cancelledAt IS NOT NULL' : 'rec.cancelledAt IS NULL');
    }

    const raw = await qb.getRawOne<{
      total: string;
      on_track: string;
      at_risk: string;
      overdue: string;
      none: string;
    }>();

    return {
      total: Number(raw?.total ?? 0),
      onTrack: Number(raw?.on_track ?? 0),
      atRisk: Number(raw?.at_risk ?? 0),
      overdue: Number(raw?.overdue ?? 0),
      none: Number(raw?.none ?? 0),
    };
  }

  async countPipeline(filters: OrderPipelineSummaryFilters): Promise<OrderPipelineSummary> {
    const notShipped = OrderRecordRepository.NOT_SHIPPED;
    const inPipeline = OrderRecordRepository.NOT_MAPPING_OR_DELETED;
    const notFailed = `NOT (${OrderRecordRepository.IS_MAPPING})`;
    const onBench = OrderRecordRepository.IS_ON_PACK_BENCH;
    const notPacked = 'rec."packedAt" IS NULL';

    const stepsQb = this.repository
      .createQueryBuilder('rec')
      .select(
        `COUNT(*) FILTER (WHERE ${inPipeline} AND ${notShipped} AND ${notPacked} AND NOT (${onBench}))`,
        'new'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${inPipeline} AND ${notShipped} AND ${notPacked} AND ${onBench})`,
        'to_pack'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${inPipeline} AND ${notShipped} AND rec."packedAt" IS NOT NULL)`,
        'packed'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notFailed} AND rec."fulfillmentState" = 'dispatched')`,
        'shipped'
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${notFailed} AND rec."fulfillmentState" = 'delivered')`,
        'delivered'
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${OrderRecordRepository.IS_MAPPING})`, 'failed')
      .where(OrderRecordRepository.hiddenScopePredicate(false))
      .andWhere('rec."cancelledAt" IS NULL')
      // Placement time, falling back to `createdAt` when the source sent none.
      // Split into two bare-column arms so each can use its own index (a
      // COALESCE over both columns forces a full scan). `createdAt` is a tz-less
      // `timestamp` written in UTC, so the bound is converted to UTC instead of
      // the column, which keeps it independent of the session TimeZone.
      .andWhere(
        `((rec."placedAt" >= :pipelineFrom AND rec."placedAt" < :pipelineTo)
          OR (rec."placedAt" IS NULL
            AND rec."createdAt" >= (CAST(:pipelineFrom AS timestamptz) AT TIME ZONE 'UTC')
            AND rec."createdAt" < (CAST(:pipelineTo AS timestamptz) AT TIME ZONE 'UTC')))`,
        { pipelineFrom: filters.from, pipelineTo: filters.to }
      );

    // Scoped by deadline, not placement, and kept apart so the deadline bound
    // can use its own index instead of riding on the placement scan.
    const dueQb = this.repository
      .createQueryBuilder('rec')
      .select('COUNT(*)', 'due_today')
      .where(OrderRecordRepository.hiddenScopePredicate(false))
      .andWhere('rec."cancelledAt" IS NULL')
      .andWhere(notShipped)
      .andWhere('rec."dispatchByAt" >= :dueFrom', { dueFrom: filters.from })
      .andWhere('rec."dispatchByAt" < :dueTo', { dueTo: filters.to });

    const [steps, due] = await Promise.all([
      stepsQb.getRawOne<{
        new: string;
        to_pack: string;
        packed: string;
        shipped: string;
        delivered: string;
        failed: string;
      }>(),
      dueQb.getRawOne<{ due_today: string }>(),
    ]);

    return {
      new: Number(steps?.new ?? 0),
      toPack: Number(steps?.to_pack ?? 0),
      packed: Number(steps?.packed ?? 0),
      shipped: Number(steps?.shipped ?? 0),
      delivered: Number(steps?.delivered ?? 0),
      failed: Number(steps?.failed ?? 0),
      dueToday: Number(due?.due_today ?? 0),
    };
  }

  /**
   * Fulfillment rollup with the documented `NULL ≡ 'not-shipped'` rule applied
   * ONCE (#2309) — the SQL counterpart of the single normalisation at the top of
   * `deriveOrderLifecyclePhase`, so no arm of the `CASE` below re-tests for null.
   *
   * Note the deliberate idiom divergence from `NOT_SHIPPED` above, which spells
   * the same rule as an explicit `IS NULL OR ...`: that fragment is a boolean
   * PREDICATE, this one is a VALUE the `CASE` arms compare against, so folding
   * them into one form is not possible without making one of the two clumsier.
   */
  private static readonly LIFECYCLE_FULFILLMENT = `COALESCE(rec."fulfillmentState", 'not-shipped')`;

  /**
   * The per-phase SQL predicates of the derived-lifecycle `CASE` (#2309,
   * ADR-059) — the twin of `deriveOrderLifecyclePhase`'s `if` ladder, arm for
   * arm.
   *
   * **Typed `Record<OrderLifecyclePhase, string>` on purpose**: a phase added to
   * the vocabulary is then a COMPILE error here rather than a silently missing
   * `WHEN`, which would misfile every row that should have matched it.
   *
   * **Three arms are documented `FALSE` placeholders**, kept textually in
   * precedence position rather than deleted, so the ladder reads top-to-bottom
   * identically to the TS file and #2311's mirror-check script can diff the two.
   * `FALSE` is the only honest twin while the facts they test have no persisted
   * source: writing anything else would claim a state OL does not record.
   */
  private static readonly LIFECYCLE_PHASE_PREDICATES: Record<OrderLifecyclePhase, string> = {
    // 1. A cancel wins over everything, incl. a dispatched or delivered shipment.
    cancelled: `rec."cancelledAt" IS NOT NULL`,
    // 2. Posture B — no persisted source until Wave 4 (`authority` lives on
    //    `Connection.config`, not on `order_records`, so it is not even joinable
    //    here). NOTE FOR #2311: this is NOT a single-phase equivalence in TS —
    //    the corresponding arm is a declared-phase PASSTHROUGH that can return
    //    ANY phase in the vocabulary (`vendorDeclaredPhase ?? 'vendor_authoritative'`).
    //    A mirror check must therefore not read `FALSE` as "this arm means
    //    `vendor_authoritative`"; it means "unreachable until Wave 4".
    vendor_authoritative: 'FALSE',
    // 3-5. Observed fulfilment outcomes, in rollup precedence. The rollup has no
    //      `in-transit` value: `dispatched` is what derives to `in_transit`.
    delivered: `${OrderRecordRepository.LIFECYCLE_FULFILLMENT} = 'delivered'`,
    in_transit: `${OrderRecordRepository.LIFECYCLE_FULFILLMENT} = 'dispatched'`,
    fulfillment_failed: `${OrderRecordRepository.LIFECYCLE_FULFILLMENT} = 'failed'`,
    // 6. A hold is a DECISION. Reads the #2340 projection, never `order_holds`
    //    directly: this `CASE` backs the phase-summary buckets and `?phase=`,
    //    and a correlated join per bucket over an already non-sargable
    //    expression is not a cost the list can carry. The column is a cache and
    //    `orders.holds.reconcile` repairs it; the hold GATES still read the
    //    table. Note this arm is deliberately WIDER than the TS ladder's, which
    //    coerces via `isHoldReason` - an unrecognised persisted value derives
    //    `ready` there and `held` here. Unreachable while `OrderHoldService` is
    //    the only writer, and the reconcile clears such a value.
    held: `rec."activeHoldReason" IS NOT NULL`,
    // 7. An OL-authored intention in flight (#3540): an OPEN `order_changes` row
    //    of an order-amending kind. `return.*` kinds are about a return, not the
    //    order, so they are excluded by prefix. The status list and the prefix
    //    are the same facts as `OPEN_ORDER_CHANGE_STATUSES` and
    //    `OrderAmendmentRequestKindValues`, rendered from them rather than
    //    restated.
    amending: HAS_OPEN_AMENDMENT_SQL,
    // 8. OL's own ingest incompleteness.
    blocked: `rec."recordStatus" IN ('awaiting_mapping','source_deleted')`,
    // 9. Residual — always matches, which is what makes the `CASE` total.
    ready: 'TRUE',
  };

  /**
   * The one derived-phase expression (#2309). Built by ITERATING
   * `OrderLifecyclePhaseValues`, which is declared in precedence order, so the
   * precedence is **imported here, never restated** — reordering the vocabulary
   * propagates to this `CASE` for free, the same property the pure derivation
   * holds.
   *
   * Every phase literal is a compile-time constant off that frozen vocabulary
   * and never request data (same posture as `IS_SALES_DOCUMENT_BLOCKED`), so the
   * interpolation carries no injection surface. The trailing `ELSE` is
   * unreachable given the `ready: 'TRUE'` arm and exists only so the expression
   * can never evaluate to NULL.
   */
  private static readonly LIFECYCLE_PHASE_EXPR = `CASE ${OrderLifecyclePhaseValues.map(
    (phase) => `WHEN ${OrderRecordRepository.LIFECYCLE_PHASE_PREDICATES[phase]} THEN '${phase}'`
  ).join(' ')} ELSE 'ready' END`;

  /**
   * Narrow a `findMany` query to a single derived lifecycle phase (#2309).
   *
   * Tests the SAME single expression the phase summary buckets test — so no
   * per-arm predicate can drift from its own count, unlike the hand-composed
   * health pair. Parameterised on the requested phase.
   *
   * Clock-free by ADR-059, so unlike `applySlaFilter` this can never disagree
   * with the row's own `lifecyclePhase` by milliseconds.
   *
   * **Cost, recorded as known rather than discovered (#2441 review S-2):** the
   * predicate is a `CASE` over four columns, so it is NON-SARGABLE — no index
   * can serve it — and `findMany` ends in `getManyAndCount()`, which evaluates
   * it twice per request (once for the page, once for the count). This matches
   * the `IS_SALES_DOCUMENT_BLOCKED` precedent above, so it is consistent rather
   * than novel. The escape hatch, if `?phase=` ever becomes a default chip on
   * `/orders` rather than an opt-in one, is an expression index on this same
   * `LIFECYCLE_PHASE_EXPR` — which is available precisely because the filter and
   * the summary buckets test ONE expression rather than per-arm predicates.
   */
  /**
   * The three scope arms every summary reader shares (#2441 review S-3).
   *
   * `countByHealth`, `countFailedSyncValue`, `countBySla` and
   * `countByLifecyclePhase` each hand-copied this identical block, which
   * `countByLifecyclePhase`'s own docblock flagged as a drift hazard — a fifth
   * filter added to `OrderHealthSummaryFilters` had to be remembered in four
   * places, and being remembered in three of them is the silent failure.
   *
   * **`cancelled` is deliberately NOT here.** It is the one arm the four readers
   * genuinely disagree about — `countBySla` honours it (#2306), the other three
   * ignore it, each for its own documented reason — so it stays an explicit
   * statement at the call site that wants it. Folding it in would either impose
   * one reader's stance on all four or need a flag, and a flag is how the
   * disagreement stops being visible. This helper carries only what is
   * genuinely common; the asymmetry stays where a reader can see it.
   */
  /**
   * #4289 - the ONE definition of the hidden-order scope. The list builder and
   * every summary reader apply it, so the KPI cards cannot count orders the
   * list excludes by default.
   */
  private static hiddenScopePredicate(hidden: boolean | undefined): string {
    return hidden === true ? 'rec."hiddenAt" IS NOT NULL' : 'rec."hiddenAt" IS NULL';
  }

  private static applySummaryScope(
    qb: SelectQueryBuilder<OrderRecordOrmEntity>,
    filters: OrderHealthSummaryFilters
  ): void {
    qb.andWhere(OrderRecordRepository.hiddenScopePredicate(filters.hidden));
    if (filters.salesSpaceId) {
      qb.andWhere(OrderRecordRepository.OF_SALES_SPACE_SQL, { salesSpaceId: filters.salesSpaceId });
    }
    if (filters.sourceConnectionId) {
      qb.andWhere('rec.sourceConnectionId = :sourceConnectionId', {
        sourceConnectionId: filters.sourceConnectionId,
      });
    }
    if (filters.customerId) {
      qb.andWhere('rec.customerId = :customerId', { customerId: filters.customerId });
    }
    if (filters.createdFrom) {
      qb.andWhere('rec.createdAt >= :createdFrom', { createdFrom: filters.createdFrom });
    }
    if (filters.createdTo) {
      qb.andWhere('rec.createdAt <= :createdTo', { createdTo: filters.createdTo });
    }
  }

  private applyLifecyclePhaseFilter(
    qb: SelectQueryBuilder<OrderRecordOrmEntity>,
    lifecyclePhase: OrderLifecyclePhase
  ): void {
    qb.andWhere(`${OrderRecordRepository.LIFECYCLE_PHASE_EXPR} = :lifecyclePhase`, {
      lifecyclePhase,
      openChangeTtlMs: resolveOrderChangeOpenTtlMs(),
    });
  }

  /**
   * Derived lifecycle-phase count summary (#2309, ADR-059) — the lifecycle twin
   * of `countByHealth` / `countBySla`.
   *
   * Every bucket tests the SAME `LIFECYCLE_PHASE_EXPR` for equality with a
   * different phase, so the partition invariant (`total` = Σ buckets) holds by
   * construction rather than by review, and the chip counts always match the
   * rows `?phase=` returns.
   *
   * **`filters.cancelled` is deliberately IGNORED**, mirroring `countByHealth`'s
   * stance (`countBySla` is the one honouring it, #2306) and for a stronger
   * reason of its own: cancellation is this partition's TOP arm, so scoping by it
   * would re-scope the very axis the partition expresses — `cancelled: false`
   * would report a `cancelled` bucket of 0 while still labelling it a count of
   * cancellations. The source/customer/date arms it DOES honour now come from
   * the shared `applySummaryScope` (#2441 review S-3), so a filter added to
   * `OrderHealthSummaryFilters` reaches all four summary readers at once
   * instead of needing to be remembered in four places.
   *
   * **Cost, recorded as known rather than discovered (#2441 review S-1):**
   * Postgres does not CSE the repeated `CASE` across the nine `FILTER` clauses,
   * so this evaluates the 9-arm expression up to nine times per scanned row. A
   * `SELECT <expr> AS phase … GROUP BY 1` would evaluate it once. It is kept in
   * the `FILTER` shape deliberately: it is the shape `countByHealth` and
   * `countBySla` both use, and it returns ONE row whose `total` and buckets are
   * computed in the same pass — which is what makes `total` = Σ buckets true by
   * construction rather than by reassembly in application code. Revisit if this
   * summary ever shows up in profiling; the rewrite is local to this method.
   */
  async countByLifecyclePhase(
    filters: OrderHealthSummaryFilters
  ): Promise<OrderLifecyclePhaseSummary> {
    const qb = this.repository.createQueryBuilder('rec').select('COUNT(*)', 'total');
    for (const phase of OrderLifecyclePhaseValues) {
      qb.addSelect(
        `COUNT(*) FILTER (WHERE ${OrderRecordRepository.LIFECYCLE_PHASE_EXPR} = '${phase}')`,
        phase
      );
    }

    // The `amending` arm's TTL bound (#3540): an open change older than the TTL is
    // not open, matching `OrderChangeRepository.findOrderIdsWithOpenChanges`.
    qb.setParameter('openChangeTtlMs', resolveOrderChangeOpenTtlMs());
    OrderRecordRepository.applySummaryScope(qb, filters);

    const raw = await qb.getRawOne<Record<string, string>>();
    const count = (key: string): number => Number(raw?.[key] ?? 0);

    return {
      total: count('total'),
      cancelled: count('cancelled'),
      vendorAuthoritative: count('vendor_authoritative'),
      delivered: count('delivered'),
      inTransit: count('in_transit'),
      fulfillmentFailed: count('fulfillment_failed'),
      held: count('held'),
      amending: count('amending'),
      blocked: count('blocked'),
      ready: count('ready'),
    };
  }

  /**
   * Push a fulfillment-rollup value onto the order (#1108). Called from the
   * shipping context after any shipment-status mutation (best-effort projection).
   * Idempotent — sets the absolute value. No-op (no throw) when the order row
   * doesn't exist, so a shipment that references an order OL hasn't recorded
   * never fails the shipment op.
   */
  async updateFulfillmentState(
    internalOrderId: string,
    fulfillmentState: FulfillmentRollupState
  ): Promise<boolean> {
    if ((SHIPPED_FULFILLMENT_STATES as readonly string[]).includes(fulfillmentState)) {
      // The transition write: only a row not already shipped matches, so of two
      // racing recomputes exactly one sees `affected > 0`.
      const entered = await this.repository
        .createQueryBuilder()
        .update(OrderRecordOrmEntity)
        .set({ fulfillmentState })
        .where('"internalOrderId" = :internalOrderId', { internalOrderId })
        .andWhere('("fulfillmentState" IS NULL OR "fulfillmentState" NOT IN (:...shipped))', {
          shipped: SHIPPED_FULFILLMENT_STATES,
        })
        .execute();
      if ((entered.affected ?? 0) > 0) {
        return true;
      }
    }
    await this.repository.update({ internalOrderId }, { fulfillmentState });
    return false;
  }

  /**
   * The `paymentWritebackProblem` flag computed from a jsonb expression that is
   * ALSO the value being written, so the flag can never disagree with the
   * column it summarises. Reads the reasons straight from
   * `isPaymentWritebackProblem`'s definition: `not-sent` for a reason an
   * operator has to act on.
   */
  private static paymentWritebackProblemSql(nextValueSql: string): string {
    return (
      `EXISTS (SELECT 1 FROM jsonb_each(${nextValueSql}) AS e ` +
      `WHERE e.value->>'state' = 'not-sent' ` +
      `AND e.value->>'reason' IN ('retries-exhausted', 'rejected', 'no-total'))`
    );
  }

  async claimPaymentWriteback(
    internalOrderId: string,
    destinationConnectionId: string,
    staleBefore: Date
  ): Promise<boolean> {
    // SET expressions are evaluated against the row version the UPDATE locks,
    // so a racing claim that lost the row lock re-reads the winner's `sending`
    // entry in the WHERE and affects nothing (READ COMMITTED re-check).
    const next =
      `jsonb_set(COALESCE("paymentWriteback", '{}'::jsonb), ARRAY[$2]::text[], ` +
      `jsonb_build_object('state', 'sending', 'at', $3::text, 'attempts', ` +
      `COALESCE(("paymentWriteback"->$2->>'attempts')::int, 0)))`;
    const rows = (await this.repository.query(
      `UPDATE "order_records" SET "paymentWriteback" = ${next}, ` +
        `"paymentWritebackProblem" = ${OrderRecordRepository.paymentWritebackProblemSql(next)} ` +
        `WHERE "internalOrderId" = $1 AND (` +
        `"paymentWriteback" IS NULL OR NOT ("paymentWriteback" ? $2) ` +
        `OR "paymentWriteback"->$2->>'state' IN ('awaiting', 'retrying') ` +
        `OR ("paymentWriteback"->$2->>'state' = 'sending' ` +
        `AND ("paymentWriteback"->$2->>'at')::timestamptz < $4)) ` +
        `RETURNING "internalOrderId"`,
      [
        internalOrderId,
        destinationConnectionId,
        new Date().toISOString(),
        staleBefore.toISOString(),
      ]
    )) as unknown[];
    return OrderRecordRepository.affectedRows(rows) > 0;
  }

  async recordPaymentWriteback(
    internalOrderId: string,
    destinationConnectionId: string,
    entry: PaymentWritebackEntry
  ): Promise<void> {
    const next = `jsonb_set(COALESCE("paymentWriteback", '{}'::jsonb), ARRAY[$2]::text[], $3::jsonb)`;
    await this.repository.query(
      `UPDATE "order_records" SET "paymentWriteback" = ${next}, ` +
        `"paymentWritebackProblem" = ${OrderRecordRepository.paymentWritebackProblemSql(next)} ` +
        `WHERE "internalOrderId" = $1`,
      [internalOrderId, destinationConnectionId, JSON.stringify(entry)]
    );
  }

  async recordShippingNotice(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void> {
    const stored: ShippingNoticeEntry = {
      state: entry.state,
      at: entry.at,
      ...(entry.detail !== undefined ? { detail: truncateShippingNoticeDetail(entry.detail) } : {}),
    };
    await this.repository.query(
      `UPDATE "order_records" SET "shippingNotice" = ` +
        `jsonb_set(COALESCE("shippingNotice", '{}'::jsonb), ARRAY[$2]::text[], $3::jsonb) ` +
        `WHERE "internalOrderId" = $1 ` +
        // COALESCE, because a missing entry is NULL here and must still be written.
        `AND NOT (COALESCE("shippingNotice" -> $2::text ->> 'state', '') = ANY($4::text[]))`,
      [internalOrderId, connectionId, JSON.stringify(stored), [...ParcelLinkStateValues]]
    );
  }

  async recordParcelLink(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void> {
    const stored: ShippingNoticeEntry = {
      state: entry.state,
      at: entry.at,
      ...(entry.linkCheck !== undefined ? { linkCheck: entry.linkCheck } : {}),
    };
    await this.repository.query(
      `UPDATE "order_records" SET "shippingNotice" = ` +
        `jsonb_set(COALESCE("shippingNotice", '{}'::jsonb), ARRAY[$2]::text[], $3::jsonb) ` +
        `WHERE "internalOrderId" = $1`,
      [internalOrderId, connectionId, JSON.stringify(stored)]
    );
  }

  async markPaymentWritebackHandled(internalOrderIds: readonly string[]): Promise<number> {
    if (internalOrderIds.length === 0) return 0;
    const rows = (await this.repository.query(
      `UPDATE "order_records" AS r SET "paymentWriteback" = (` +
        `SELECT jsonb_object_agg(e.key, CASE WHEN e.value->>'state' = 'not-sent' ` +
        `AND e.value->>'reason' IN ('retries-exhausted', 'rejected', 'no-total') ` +
        `THEN e.value || jsonb_build_object('state', 'handled', 'at', $2::text) ELSE e.value END) ` +
        `FROM jsonb_each(r."paymentWriteback") AS e), ` +
        `"paymentWritebackProblem" = false ` +
        `WHERE r."internalOrderId" = ANY($1::text[]) AND r."paymentWritebackProblem" = true ` +
        `RETURNING r."internalOrderId"`,
      [internalOrderIds, new Date().toISOString()]
    )) as unknown[];
    return OrderRecordRepository.affectedRows(rows);
  }

  /**
   * `repository.query` returns the RETURNING rows for a plain UPDATE on the
   * postgres driver, but `[rows, count]` when TypeORM wraps it; accept both.
   */
  private static affectedRows(result: unknown[]): number {
    if (result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') {
      return result[1];
    }
    return result.length;
  }

  async enterDelivered(internalOrderId: string): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .update(OrderRecordOrmEntity)
      .set({ fulfillmentState: 'delivered' })
      .where('"internalOrderId" = :internalOrderId', { internalOrderId })
      .andWhere('"fulfillmentState" IS DISTINCT FROM :delivered', { delivered: 'delivered' })
      .execute();
    return (result.affected ?? 0) > 0;
  }

  async claimShippedNotification(internalOrderId: string): Promise<boolean> {
    const result = await this.repository
      .createQueryBuilder()
      .update(OrderRecordOrmEntity)
      .set({ shippedNotifiedAt: () => 'now()' })
      .where('"internalOrderId" = :internalOrderId', { internalOrderId })
      .andWhere('"shippedNotifiedAt" IS NULL')
      .andWhere('"fulfillmentState" IN (:...shipped)', { shipped: SHIPPED_FULFILLMENT_STATES })
      .execute();
    return (result.affected ?? 0) > 0;
  }

  /**
   * Push the honest item-resolution-failure state onto the order record
   * (#1689). Narrow absolute-set on `recordStatus` + `mappingFailureReason`
   * only — no read-modify-write, so it can't race a concurrent write to any
   * other column on the same row (mirrors {@link updateFulfillmentState}).
   */
  async updateItemResolutionFailure(
    internalOrderId: string,
    input: { status: OrderRecordStatus; reason: string }
  ): Promise<void> {
    await this.repository.update(
      { internalOrderId },
      { recordStatus: input.status, mappingFailureReason: input.reason }
    );
  }

  /**
   * Durably record the instant this order was cancelled (#1984).
   * First-write-wins via `COALESCE` — a redelivered cancel event or a later
   * re-poll can never overwrite an already-recorded instant. Raw parameterized
   * query (mirrors {@link updateSyncStatus}'s idiom) because
   * `Repository.update()`'s partial-entity API cannot express a `COALESCE(...)`
   * right-hand side without an unsafe string-interpolated function value.
   * No-op (no throw, no rows affected) when the order row doesn't exist yet.
   * Returns true only when this call wrote the instant (the first transition).
   */
  async markCancelled(internalOrderId: string, cancelledAt: Date): Promise<boolean> {
    // `WHERE "cancelledAt" IS NULL` keeps first-write-wins and makes the affected
    // count the answer to "did THIS call make the transition"; for a raw UPDATE
    // the count is `result[1]` (rows.length is always 2 on this driver).
    const result = (await this.repository.query(
      `UPDATE "order_records"
       SET "cancelledAt" = $1
       WHERE "internalOrderId" = $2 AND "cancelledAt" IS NULL`,
      [cancelledAt, internalOrderId]
    )) as [unknown, number];
    return result[1] > 0;
  }

  /**
   * Set or clear the sales-document block (#2100) and the matched routing rule
   * (#3186). Narrow absolute-set on the FOUR `salesDocumentBlock*` /
   * `salesDocumentMatchedRuleId` columns only — no read-modify-write, so it
   * can't race a concurrent write to any other column on the same row (mirrors
   * {@link updateItemResolutionFailure}).
   *
   * Unlike {@link markCancelled}, this is deliberately last-write-wins rather than
   * first-write-wins: the gate re-decides on every transition, so the NEWEST answer
   * is the truthful one and an older reason must not survive it. `matchedRule`
   * moves the same way, in the SAME statement, but is guarded and compared
   * INDEPENDENTLY of the three block columns — a rule can decide the kind while
   * issuance stays blocked for an unrelated reason, so neither's null-ness may be
   * inferred from the other's.
   */
  async updateSalesDocumentBlock(
    internalOrderId: string,
    block: SalesDocumentBlock | null,
    matchedRule: SalesDocumentMatchedRuleWrite
  ): Promise<void> {
    // The no-op guard lives HERE, in the WHERE clause, rather than in the caller
    // (#2100 review). A caller-side comparison had to hold a record it read before
    // the destination round-trip, so a concurrent writer — the manual-issue clear,
    // or the sibling ingestion path the `toOrm` comment already warns about — could
    // change the row in between and make a genuinely new answer look unchanged.
    // `IS DISTINCT FROM` is NULL-safe, so this is exact for the clear case too, and
    // it keeps the `@UpdateDateColumn` bump off the overwhelmingly common
    // `null -> null` path without giving up last-write-wins.
    // The two instants (#2248 / #2245 F4) are derived from the TRANSITION, in the
    // same statement, because they are facts about when the reason column changed
    // and only this UPDATE knows both the old and the new value. Computing them
    // caller-side would need a read first, which is exactly the race the no-op
    // guard below exists to avoid.
    //
    // `blockedAt` is stamped only on none -> blocked, so it survives a change of
    // reason and keeps measuring how long the order has actually been held. A
    // reason that changes (manual, then missing-tax-rate) is the same episode from
    // the operator's point of view; restamping would reset an age they are
    // watching. `releasedAt` is stamped on blocked -> none and cleared whenever a
    // block starts, so the pair always describes the CURRENT episode rather than
    // an arbitrary mix of two.
    //
    // `preserve` (#3186 review) drops the rule column out of BOTH the SET list
    // and the no-op guard rather than writing back a value read a moment ago:
    // the manual-issue clear path has no opinion on which rule chose the kind,
    // and a read-then-write there would reintroduce exactly the race this
    // statement's caller-free guard exists to avoid. Only `$n` placeholders are
    // composed below — never a value — so the statement stays fully bound.
    // $4/$5 (#3583): the connection and kind the block is about. Set for a
    // batched order (its place in that connection's batch queue), null
    // otherwise, and moved in the SAME statement so the queue can never name a
    // connection the reason has already left.
    const params: Array<string | null> = [
      block?.reason ?? null,
      block?.unresolvedReason ?? null,
      block?.detail ?? null,
      block?.connectionId ?? null,
      block?.documentKind ?? null,
      block?.params ? JSON.stringify(block.params) : null,
    ];
    let matchedRuleAssignment = '';
    let matchedRuleGuard = '';
    if (matchedRule.action === 'set') {
      params.push(matchedRule.matchedRuleId);
      const placeholder = `$${params.length}`;
      matchedRuleAssignment = `"salesDocumentMatchedRuleId" = ${placeholder},`;
      matchedRuleGuard = `OR "salesDocumentMatchedRuleId" IS DISTINCT FROM ${placeholder}`;
    }
    params.push(internalOrderId);
    const orderIdPlaceholder = `$${params.length}`;

    await this.repository.query(
      `UPDATE "order_records"
          SET "salesDocumentBlockReason" = $1,
              "salesDocumentUnresolvedReason" = $2,
              "salesDocumentBlockDetail" = $3,
              "salesDocumentBlockConnectionId" = $4,
              "salesDocumentBlockDocumentKind" = $5,
              "salesDocumentBlockParams" = $6::jsonb,
              ${matchedRuleAssignment}
              "salesDocumentBlockedAt" = CASE
                WHEN $1 IS NOT NULL AND "salesDocumentBlockReason" IS NULL THEN now()
                ELSE "salesDocumentBlockedAt"
              END,
              "salesDocumentBlockReleasedAt" = CASE
                WHEN $1 IS NULL AND "salesDocumentBlockReason" IS NOT NULL THEN now()
                WHEN $1 IS NOT NULL THEN NULL
                ELSE "salesDocumentBlockReleasedAt"
              END,
              "updatedAt" = now()
        WHERE "internalOrderId" = ${orderIdPlaceholder}
          AND ("salesDocumentBlockReason" IS DISTINCT FROM $1
            OR "salesDocumentUnresolvedReason" IS DISTINCT FROM $2
            OR "salesDocumentBlockDetail" IS DISTINCT FROM $3
            OR "salesDocumentBlockConnectionId" IS DISTINCT FROM $4
            OR "salesDocumentBlockDocumentKind" IS DISTINCT FROM $5
            OR "salesDocumentBlockParams" IS DISTINCT FROM $6::jsonb
            ${matchedRuleGuard})`,
      params
    );
  }

  /**
   * Persist why the fulfilment intercept HELD this order (#2396), or clear it.
   *
   * Modelled on {@link updateSalesDocumentBlock}, and last-write-wins for the
   * same reason: the intercept re-decides on every transition, so the NEWEST
   * answer is the truthful one and an older reason must not survive it.
   *
   * The no-op guard lives HERE, in the `WHERE` clause, rather than in the
   * caller. `IS DISTINCT FROM` is NULL-safe, so it is exact for the clear case
   * too, and it keeps the `@UpdateDateColumn` bump off the overwhelmingly
   * common `null -> null` path — which is EVERY ingestion on every install
   * today, since no router is wired. `updatedAt` is a live filter axis
   * (`FulfillmentStatusSyncService` scans `updatedSince`), so bumping it on
   * every order for a column that did not change would be a real cost.
   *
   * No-op (no throw) when the order row doesn't exist, mirroring
   * {@link updateFulfillmentState}'s residual-race tolerance.
   */
  async updateFulfillmentBlock(
    internalOrderId: string,
    block: FulfillmentBlock | null
  ): Promise<void> {
    await this.repository.query(
      `UPDATE "order_records"
          SET "fulfillmentBlockReason" = $1,
              "fulfillmentBlockDetail" = $2,
              "fulfillmentBlockedAt" = CASE
                WHEN $1::text IS NULL THEN NULL
                WHEN "fulfillmentBlockReason" IS NULL THEN now()
                ELSE "fulfillmentBlockedAt"
              END,
              "updatedAt" = now()
        WHERE "internalOrderId" = $3
          AND ("fulfillmentBlockReason" IS DISTINCT FROM $1
            OR "fulfillmentBlockDetail" IS DISTINCT FROM $2)`,
      [block?.reason ?? null, block?.detail ?? null, internalOrderId]
    );
  }

  /**
   * #2703 / #2704 — the destination-routing block, copying
   * {@link updateFulfillmentBlock} exactly.
   *
   * The no-op guard lives HERE, in the `WHERE`, rather than in the caller.
   * `IS DISTINCT FROM` is NULL-safe, so it is exact for the clear case too, and
   * it keeps the `@UpdateDateColumn` bump off the overwhelmingly common
   * `null -> null` path — which is EVERY order on every install today, since no
   * production caller populates `destinationConnectionIds`. `updatedAt` is a live
   * filter axis (`FulfillmentStatusSyncService` scans `updatedSince`), so bumping
   * it on every order for a column that did not change would be a real cost.
   *
   * No-op (no throw) when the order row doesn't exist.
   */
  async updateDestinationRoutingBlock(
    internalOrderId: string,
    block: DestinationRoutingBlock | null
  ): Promise<void> {
    await this.repository.query(
      `UPDATE "order_records"
          SET "destinationRoutingBlockReason" = $1,
              "destinationRoutingBlockDetail" = $2,
              "updatedAt" = now()
        WHERE "internalOrderId" = $3
          AND ("destinationRoutingBlockReason" IS DISTINCT FROM $1
            OR "destinationRoutingBlockDetail" IS DISTINCT FROM $2)`,
      [block?.reason ?? null, block?.detail ?? null, internalOrderId]
    );
  }

  /**
   * #3485 — keyset page for `fulfillment.work.rerouteSweep`. Served by the
   * primary key at v1 volumes; see the port for why it is keyset and why it is
   * keyed on `internalOrderId` rather than `updatedAt`.
   */
  async listOrderIdsByFulfillmentBlockReasons(
    reasons: readonly FulfillmentBlockReason[],
    page: { readonly afterOrderId: string | null; readonly limit: number }
  ): Promise<HeldOrderRef[]> {
    if (reasons.length === 0 || page.limit <= 0) return [];

    const query = this.repository
      .createQueryBuilder('rec')
      .select('rec.internalOrderId', 'internalOrderId')
      .addSelect('rec.fulfillmentBlockedAt', 'fulfillmentBlockedAt')
      .where('rec.fulfillmentBlockReason IN (:...reasons)', { reasons: [...reasons] })
      .orderBy('rec.internalOrderId', 'ASC')
      .limit(page.limit);

    if (page.afterOrderId !== null) {
      query.andWhere('rec.internalOrderId > :after', { after: page.afterOrderId });
    }

    const rows = await query.getRawMany<{
      internalOrderId: string;
      fulfillmentBlockedAt: Date | string | null;
    }>();
    return rows.map((row) => ({
      orderId: row.internalOrderId,
      blockedAt: row.fulfillmentBlockedAt === null ? null : new Date(row.fulfillmentBlockedAt),
    }));
  }

  /**
   * #3558 — held orders that contain a variant. A join on the indexed
   * `order_line_items.orderRecordId`; `DISTINCT` because an order may carry the
   * same variant on two lines.
   */
  async listOrderIdsHeldForVariant(
    reasons: readonly FulfillmentBlockReason[],
    variantId: string,
    limit: number
  ): Promise<string[]> {
    if (reasons.length === 0 || limit <= 0) return [];

    const rows = await this.repository
      .createQueryBuilder('rec')
      .select('rec.internalOrderId', 'internalOrderId')
      .distinct(true)
      .innerJoin(OrderLineItemOrmEntity, 'line', 'line.orderRecordId = rec.internalOrderId')
      .where('rec.fulfillmentBlockReason IN (:...reasons)', { reasons: [...reasons] })
      .andWhere('line.variantId = :variantId', { variantId })
      .orderBy('rec.internalOrderId', 'ASC')
      .limit(limit)
      .getRawMany<{ internalOrderId: string }>();
    return rows.map((row) => row.internalOrderId);
  }

  /**
   * #3455 — the sole writer of `fulfillmentRoutingSkipReason`, level-triggered by
   * the ingestion intercept: it stores the answer INCLUDING `null`, which is what
   * clears a stale reason once the order is routed or the OMS is switched off.
   *
   * The same `IS DISTINCT FROM` guard as {@link updateFulfillmentBlock}, for the
   * same reason: the overwhelmingly common `null -> null` path (every ingestion
   * on an install with the OMS off) must not bump `updatedAt`, a live filter axis.
   *
   * No-op (no throw) when the order row doesn't exist.
   */
  async updateFulfillmentRoutingSkipReason(
    internalOrderId: string,
    reason: FulfillmentRoutingSkipReason | null
  ): Promise<void> {
    await this.repository.query(
      `UPDATE "order_records"
          SET "fulfillmentRoutingSkipReason" = $1,
              "updatedAt" = now()
        WHERE "internalOrderId" = $2
          AND "fulfillmentRoutingSkipReason" IS DISTINCT FROM $1`,
      [reason, internalOrderId]
    );
  }

  /**
   * How many orders carry at least one COUNTED OMS inert state (#2352)?
   *
   * The `Needs attention (N)` count's order half. Deliberately a COUNT of ORDERS
   * rather than of entries: the surface renders one row per affected order, and
   * an order carrying two states is one thing for the operator to look at, not two.
   *
   * Unrecognised reasons are excluded by {@link HAS_OMS_ATTENTION}'s explicit
   * list, so a value from a newer release that was then rolled back cannot become
   * a red number with no badge anywhere to explain it (spec §4.4 S2-5).
   */
  async countOrdersWithOmsAttention(): Promise<number> {
    const rows = (await this.repository.query(
      `SELECT COUNT(*)::int AS count
         FROM "order_records" rec
        WHERE ${OrderRecordRepository.HAS_OMS_ATTENTION}`
    )) as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  /**
   * Set — or clear — ONE producer's OMS inert state (#2352).
   *
   * The statement itself is `buildAuthorityAttentionUpsertSql`, shared with
   * `ReturnRepository.updateOmsAttention`: its correctness rests on four
   * clauses — a `FOR UPDATE` read that closes the lost-update window, the
   * producer-scoped removal and replacement, `since` carried forward, and a
   * deterministic order that makes the no-op guard exact — and two
   * hand-maintained copies of that is the drift hazard the repo's mirror scripts
   * exist for. Its docblock carries the reasoning; this method owns only the
   * outcome-to-payload mapping and the error posture.
   */
  async updateOmsAttention<P extends AuthorityAttentionProducer>(
    internalOrderId: string,
    producer: P,
    outcome: AuthorityAttentionOutcome<P>
  ): Promise<void> {
    if (outcome.kind === 'indeterminate') {
      // Leave the stored entry alone. Clearing on a transient failure would
      // erase a true reason and replace it with silence (#2100).
      return;
    }

    await this.repository.query(
      buildAuthorityAttentionUpsertSql({
        table: 'order_records',
        idColumn: 'internalOrderId',
        alias: 'rec',
      }),
      [
        internalOrderId,
        producer,
        buildAuthorityAttentionPayload(producer, outcome.kind === 'blocked' ? outcome : null),
        new Date().toISOString(),
      ]
    );
  }

  /**
   * Claim the first-attempt FX intent (#2124). Conditional write — `IsNull()`
   * in the WHERE is what makes this atomic under two concurrent first attempts:
   * exactly one UPDATE can affect the row, and the loser adopts the winner's
   * intent rather than pinning a second currency for the same order. Mirrors
   * `ShipmentRepository.claimWaybillRelay`'s shape.
   */
  async claimFxIntentIfAbsent(internalOrderId: string, intent: OrderFxIntent): Promise<boolean> {
    const result = await this.repository.update(
      { internalOrderId, fxIntendedCurrency: IsNull() },
      { fxIntendedCurrency: intent.reportingCurrency, fxRule: intent.fxRule }
    );
    return (result.affected ?? 0) > 0;
  }

  /**
   * Stamp the reporting-currency figures at most once (#2124). All five stamp
   * columns move in ONE statement so the group can never half-apply, and the
   * `reportingCurrency: IsNull()` guard is what makes the write
   * stamp-once — a second attempt (retry job, sweep, redelivered event) affects
   * zero rows and leaves the already-reported figure untouched.
   *
   * The predicate is deliberately `reportingCurrency`, not
   * `fxIntendedCurrency`: the intent is claimed before the rate lookup, so it is
   * populated by the time any stamp is attempted.
   */
  async stampFxIfAbsent(internalOrderId: string, stamp: OrderFxStamp): Promise<boolean> {
    const result = await this.repository.update(
      { internalOrderId, reportingCurrency: IsNull() },
      {
        reportingCurrency: stamp.reportingCurrency,
        reportingTotalAmount: stamp.reportingTotalAmount,
        exchangeRateId: stamp.exchangeRateId,
        fxRule: stamp.fxRule,
        fxStampedAt: stamp.fxStampedAt,
      }
    );
    return (result.affected ?? 0) > 0;
  }

  /**
   * Mark this order packed (#2287). Conditional write in the
   * `claimFxIntentIfAbsent` / `ShipmentRepository.claimWaybillRelay` shape:
   * `packedAt: IsNull()` in the WHERE is what makes the first mark win, so a
   * second POST (double-click, retry, a second operator) affects zero rows and
   * leaves the original instant AND the original actor intact.
   *
   * Both columns move in the same statement deliberately. A `markCancelled`-style
   * `COALESCE("packedAt", $1)` would keep the timestamp but still overwrite
   * `packedByUserId` — the two are one fact and must move together.
   */
  async markPacked(
    internalOrderId: string,
    packedAt: Date,
    packedByUserId: string
  ): Promise<boolean> {
    const result = await this.repository.update(
      { internalOrderId, packedAt: IsNull() },
      { packedAt, packedByUserId, updatedAt: new Date() }
    );
    return (result.affected ?? 0) > 0;
  }

  /** #3608 - sole writer of the denormalised unread buyer-message count. */
  async setUnreadBuyerMessages(internalOrderId: string, count: number): Promise<void> {
    await this.repository.update({ internalOrderId }, { unreadBuyerMessages: count });
  }

  /**
   * Mark this order's buyer note read (#3538). Fill-once, in the
   * {@link markPacked} shape: `buyerNoteReadAt: IsNull()` in the WHERE makes the
   * first mark win and a replay affect zero rows, and both columns move in one
   * statement so the instant and the actor are never split across two callers.
   */
  async setGiftOrder(internalOrderId: string, isGiftOrder: boolean): Promise<boolean> {
    const result = await this.repository.update({ internalOrderId }, { isGiftOrder });
    return (result.affected ?? 0) > 0;
  }

  async markBuyerNoteRead(
    internalOrderId: string,
    readAt: Date,
    readByUserId: string
  ): Promise<boolean> {
    const result = await this.repository.update(
      { internalOrderId, buyerNoteReadAt: IsNull() },
      { buyerNoteReadAt: readAt, buyerNoteReadByUserId: readByUserId }
    );
    return (result.affected ?? 0) > 0;
  }

  /**
   * The eligibility predicate shared by the trial run and the live sweep
   * (#4289). Returns the SQL fragments and their parameters so the two cannot
   * disagree about which orders a rule reaches.
   */
  private buildBuyerDataEligibility(scope: BuyerDataRetentionScope): {
    hide: string;
    erase: string;
    eraseHides: string;
    any: string;
    where: string;
    params: unknown[];
  } {
    const params: unknown[] = [];
    const bind = (value: unknown, cast: string): string => {
      params.push(value);
      return `$${String(params.length)}::${cast}`;
    };
    const hideBound = scope.hideBefore !== null ? bind(scope.hideBefore, 'timestamptz') : null;
    const eraseBound = scope.eraseBefore !== null ? bind(scope.eraseBefore, 'timestamptz') : null;
    const hide =
      hideBound !== null
        ? `(rec."hiddenAt" IS NULL AND ${BUYER_DATA_AGE_SQL} < ${hideBound})`
        : 'false';
    const erase =
      eraseBound !== null
        ? `(rec."personalDataErasedAt" IS NULL AND ${BUYER_DATA_AGE_SQL} < ${eraseBound})`
        : 'false';
    const eraseHides =
      scope.eraseHides && eraseBound !== null
        ? `(rec."hiddenAt" IS NULL AND ${BUYER_DATA_AGE_SQL} < ${eraseBound})`
        : 'false';
    const any = `(${hide} OR ${erase} OR ${eraseHides})`;
    const where =
      scope.connectionId !== undefined
        ? `rec."sourceConnectionId" = ${bind(scope.connectionId, 'uuid')} AND ${any}`
        : any;
    return { hide, erase, eraseHides, any, where, params };
  }

  async countBuyerDataRetentionCandidates(
    scope: BuyerDataRetentionScope
  ): Promise<BuyerDataRetentionCounts> {
    const e = this.buildBuyerDataEligibility(scope);
    const rows = (await this.repository.query(
      `SELECT
         COUNT(*) FILTER (WHERE (${e.hide} OR ${e.eraseHides}) AND NOT ${BUYER_DATA_PROTECTED_SQL}) AS to_hide,
         COUNT(*) FILTER (WHERE ${e.erase} AND NOT ${BUYER_DATA_PROTECTED_SQL}) AS to_erase,
         COUNT(*) FILTER (WHERE ${e.erase} AND rec."hiddenAt" IS NOT NULL AND NOT ${BUYER_DATA_PROTECTED_SQL}) AS already_hidden_due_for_erase,
         COUNT(*) FILTER (WHERE ${e.any} AND NOT ${BUYER_DATA_PROTECTED_SQL}) AS total,
         COUNT(*) FILTER (WHERE ${BUYER_DATA_PROTECTED_SQL}) AS skipped,
         COUNT(*) FILTER (WHERE ${BUYER_DATA_OPEN_RETURN_SQL}) AS skipped_open_return,
         COUNT(*) FILTER (WHERE NOT ${BUYER_DATA_OPEN_RETURN_SQL} AND ${BUYER_DATA_HOLD_SQL}) AS skipped_hold,
         COUNT(*) FILTER (WHERE NOT ${BUYER_DATA_OPEN_RETURN_SQL} AND NOT ${BUYER_DATA_HOLD_SQL}
                          AND ${BUYER_DATA_INVOICE_PENDING_SQL}) AS skipped_invoice_pending
       FROM "order_records" rec
       WHERE ${e.where}`,
      e.params
    )) as {
      to_hide: string;
      to_erase: string;
      already_hidden_due_for_erase: string;
      total: string;
      skipped: string;
      skipped_open_return: string;
      skipped_hold: string;
      skipped_invoice_pending: string;
    }[];
    const row = rows[0];
    return {
      toHide: Number(row?.to_hide ?? 0),
      toErase: Number(row?.to_erase ?? 0),
      alreadyHiddenDueForErase: Number(row?.already_hidden_due_for_erase ?? 0),
      total: Number(row?.total ?? 0),
      skippedProtected: Number(row?.skipped ?? 0),
      skippedByReason: {
        openReturn: Number(row?.skipped_open_return ?? 0),
        hold: Number(row?.skipped_hold ?? 0),
        invoicePending: Number(row?.skipped_invoice_pending ?? 0),
      },
    };
  }

  /**
   * Age histogram of the order book in 30-day buckets (#4289), sparse: the
   * service densifies it. Ages are computed against the caller's `now` so a
   * test is deterministic. One grouped scan; if it ever hurts on a very large
   * book, an index on (sourceConnectionId, COALESCE("placedAt","createdAt"))
   * would help - none is added here.
   */
  async getBuyerDataAgeHistogram(
    now: Date,
    connectionId?: string
  ): Promise<BuyerDataAgeHistogramRows> {
    const params: unknown[] = [now];
    let scopeSql = '';
    if (connectionId !== undefined) {
      params.push(connectionId);
      scopeSql = `WHERE rec."sourceConnectionId" = $2::uuid`;
    }
    const rows = (await this.repository.query(
      `SELECT
         LEAST(${String(BUYER_DATA_HISTOGRAM_CAP_MONTHS)},
               GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ($1::timestamptz - ${BUYER_DATA_AGE_SQL})) / 86400 / 30)))::int AS age_months,
         COUNT(*) FILTER (WHERE rec."hiddenAt" IS NULL AND rec."personalDataErasedAt" IS NULL) AS visible,
         COUNT(*) FILTER (WHERE rec."hiddenAt" IS NOT NULL AND rec."personalDataErasedAt" IS NULL) AS hidden,
         COUNT(*) FILTER (WHERE rec."personalDataErasedAt" IS NOT NULL) AS erased,
         COUNT(*) AS total,
         MIN(${BUYER_DATA_AGE_SQL}) AS oldest
       FROM "order_records" rec
       ${scopeSql}
       GROUP BY 1
       ORDER BY 1`,
      params
    )) as {
      age_months: number;
      visible: string;
      hidden: string;
      erased: string;
      total: string;
      oldest: Date | string;
    }[];
    let totalOrders = 0;
    let oldestPlacedAt: Date | null = null;
    for (const row of rows) {
      totalOrders += Number(row.total);
      const oldest = new Date(row.oldest);
      if (oldestPlacedAt === null || oldest < oldestPlacedAt) oldestPlacedAt = oldest;
    }
    return {
      rows: rows.map((row) => ({
        ageMonths: Number(row.age_months),
        visible: Number(row.visible),
        hidden: Number(row.hidden),
        erased: Number(row.erased),
      })),
      totalOrders,
      oldestPlacedAt,
    };
  }

  async countVisibleOrdersForBuyerData(connectionId?: string): Promise<number> {
    const qb = this.repository
      .createQueryBuilder('rec')
      .where(OrderRecordRepository.hiddenScopePredicate(false));
    if (connectionId !== undefined) {
      qb.andWhere('rec.sourceConnectionId = :connectionId', { connectionId });
    }
    return qb.getCount();
  }

  async findBuyerDataRetentionSamples(
    scope: BuyerDataRetentionScope,
    limit: number
  ): Promise<BuyerDataRetentionSample[]> {
    const e = this.buildBuyerDataEligibility(scope);
    e.params.push(limit);
    const rows = (await this.repository.query(
      `SELECT rec."internalOrderId" AS internal_order_id,
              rec."orderSnapshot"->>'orderNumber' AS order_number,
              ${BUYER_DATA_AGE_SQL} AS placed_at
       FROM "order_records" rec
       WHERE ${e.where} AND NOT ${BUYER_DATA_PROTECTED_SQL}
       ORDER BY ${BUYER_DATA_AGE_SQL} DESC
       LIMIT $${String(e.params.length)}`,
      e.params
    )) as { internal_order_id: string; order_number: string | null; placed_at: Date | string }[];
    return rows.map((row) => ({
      orderRef: row.order_number ?? row.internal_order_id,
      placedAt: new Date(row.placed_at).toISOString(),
      // Never read from the snapshot: a preview must carry no personal data.
      maskedBuyer: buildBuyerPlaceholder(row.internal_order_id),
    }));
  }

  async hideOrdersForBuyerDataRetention(
    connectionId: string,
    before: Date,
    limit: number,
    now: Date
  ): Promise<number> {
    const result = (await this.repository.query(
      `UPDATE "order_records"
       SET "hiddenAt" = $1
       WHERE "internalOrderId" IN (
         SELECT rec."internalOrderId" FROM "order_records" rec
         WHERE rec."sourceConnectionId" = $2::uuid
           AND rec."hiddenAt" IS NULL
           AND ${BUYER_DATA_AGE_SQL} < $3::timestamptz
           AND NOT ${BUYER_DATA_PROTECTED_SQL}
         ORDER BY rec."internalOrderId"
         LIMIT $4
         FOR UPDATE SKIP LOCKED
       )`,
      [now, connectionId, before, limit]
    )) as [unknown, number];
    return result[1];
  }

  async findErasableOrdersForBuyerDataRetention(
    connectionId: string,
    before: Date,
    limit: number
  ): Promise<ErasableOrderRow[]> {
    const rows = (await this.repository.query(
      `SELECT rec."internalOrderId" AS internal_order_id,
              rec."customerId" AS customer_id,
              rec."orderSnapshot" AS order_snapshot
       FROM "order_records" rec
       WHERE rec."sourceConnectionId" = $1::uuid
         AND rec."personalDataErasedAt" IS NULL
         AND ${BUYER_DATA_AGE_SQL} < $2::timestamptz
         AND NOT ${BUYER_DATA_PROTECTED_SQL}
       ORDER BY rec."internalOrderId"
       LIMIT $3`,
      [connectionId, before, limit]
    )) as { internal_order_id: string; customer_id: string | null; order_snapshot: unknown }[];
    return rows.map((row) => ({
      internalOrderId: row.internal_order_id,
      customerId: row.customer_id,
      orderSnapshot:
        typeof row.order_snapshot === 'object' && row.order_snapshot !== null
          ? (row.order_snapshot as Record<string, unknown>)
          : {},
    }));
  }

  async erasePersonalDataForRetention(
    erasures: readonly PersonalDataErasure[],
    now: Date
  ): Promise<PersonalDataErasureResult> {
    const customerIds = new Set<string>();
    let erased = 0;
    for (const erasure of erasures) {
      // `orderEdits.address` is an operator-typed buyer address and goes with
      // the rest; so does the recipient on `buyer_email_deliveries` and
      // `document_email_deliveries` (nulled in the same transaction, same order id).
      // The guard on `personalDataErasedAt` makes a replay a no-op; the protected
      // re-check closes the window between the page read and this write, in which
      // an operator may have placed a hold.
      //
      // One transaction per order: the order row and its delivery-log rows erase
      // all-or-nothing. Were the order UPDATE to commit and a recipient UPDATE then
      // fail, the next pass would skip the order (`personalDataErasedAt` is set) and
      // the address would stay in the delivery log for good.
      const returned = await this.dataSource.transaction(
        async (manager: EntityManager): Promise<{ customer_id: string | null }[]> => {
          const rows: unknown = await manager.query(
            `UPDATE "order_records" rec
             SET "orderSnapshot" = $2::jsonb,
                 "orderEdits" = CASE WHEN rec."orderEdits" IS NULL THEN NULL
                                     ELSE rec."orderEdits" - 'address' END,
                 "buyerNote" = NULL,
                 "hasBuyerNote" = false,
                 "buyerTaxId" = NULL,
                 "searchText" = $3,
                 "personalDataErasedAt" = $4,
                 "hiddenAt" = CASE WHEN $5::boolean THEN COALESCE(rec."hiddenAt", $4) ELSE rec."hiddenAt" END
             WHERE rec."internalOrderId" = $1
               AND rec."personalDataErasedAt" IS NULL
               AND NOT ${BUYER_DATA_PROTECTED_SQL}
             RETURNING rec."customerId" AS customer_id`,
            [
              erasure.internalOrderId,
              JSON.stringify(erasure.orderSnapshot),
              erasure.searchText,
              now,
              erasure.hide,
            ]
          );
          // TypeORM returns `[rows, count]` for UPDATE ... RETURNING on some
          // driver versions and the bare row array on others.
          const tuple = rows as [{ customer_id: string | null }[], number] | undefined;
          const updated = (Array.isArray(tuple?.[0]) ? tuple?.[0] : rows) as {
            customer_id: string | null;
          }[];
          if (updated.length > 0) {
            // The buyer's address is also kept in clear text on the delivery logs
            // (nullable columns), keyed by the same order id. Only for rows this
            // statement actually erased, so a protected order keeps its history.
            await manager.query(
              `UPDATE "buyer_email_deliveries" SET "recipient" = NULL
               WHERE "internalOrderId" = $1 AND "recipient" IS NOT NULL`,
              [erasure.internalOrderId]
            );
            await manager.query(
              `UPDATE "document_email_deliveries" SET "recipient" = NULL
               WHERE "internalOrderId" = $1 AND "recipient" IS NOT NULL`,
              [erasure.internalOrderId]
            );
          }
          return updated;
        }
      );
      erased += returned.length;
      for (const row of returned) {
        if (row.customer_id !== null) {
          customerIds.add(row.customer_id);
        }
      }
    }
    return { erased, customerIds: [...customerIds] };
  }

  async findCustomerIdsWithoutPersonalDataOrders(
    customerIds: readonly string[]
  ): Promise<string[]> {
    if (customerIds.length === 0) {
      return [];
    }
    const rows = (await this.repository.query(
      `SELECT c.id AS customer_id
       FROM unnest($1::text[]) AS c(id)
       WHERE NOT EXISTS (
         SELECT 1 FROM "order_records" rec
         WHERE rec."customerId" = c.id AND rec."personalDataErasedAt" IS NULL
       )`,
      [customerIds]
    )) as { customer_id: string }[];
    return rows.map((row) => row.customer_id);
  }

  /**
   * Count the OTHER orders a customer placed before `before` (#3538, D7). Feeds
   * the derived `buyerOrderCount`; excludes the order being ingested so a
   * re-ingestion yields the same number.
   */
  async countEarlierOrdersForCustomer(
    customerId: string,
    excludeInternalOrderId: string,
    before: Date
  ): Promise<number> {
    return (
      this.repository
        .createQueryBuilder('rec')
        .where('rec.customerId = :customerId', { customerId })
        .andWhere('rec.internalOrderId != :excludeInternalOrderId', { excludeInternalOrderId })
        // N-31: a cancelled order is not an earlier purchase; equal instants
        // tie-break on the internal id so exactly one of two same-instant orders
        // counts the other.
        .andWhere('rec."cancelledAt" IS NULL')
        .andWhere(
          `(COALESCE(rec."placedAt", rec."createdAt") < :before
          OR (COALESCE(rec."placedAt", rec."createdAt") = :before
              AND rec."internalOrderId" < :excludeInternalOrderId))`,
          { before, excludeInternalOrderId }
        )
        .getCount()
    );
  }

  /**
   * Clear this order's packed fact (#2287). The `Not(IsNull())` guard is the
   * no-op idea `updateSalesDocumentBlock` puts in its WHERE: unmarking an
   * already-unpacked order affects no row, so it neither bumps `updatedAt` nor
   * is distinguishable from a missing row without a re-read (the service does
   * that re-read).
   */
  async clearPacked(internalOrderId: string): Promise<boolean> {
    const result = await this.repository.update(
      { internalOrderId, packedAt: Not(IsNull()) },
      { packedAt: null, packedByUserId: null, updatedAt: new Date() }
    );
    return (result.affected ?? 0) > 0;
  }

  /**
   * Freeze the order's bundle expansion (#3607). THE sole writer of
   * `lineExpansion`; written once, at ingestion, before reservation. The
   * `IS NULL` guard is the single-writer-once rule: a re-poll, a retry or a
   * later definition edit changes nothing, and the stored value is returned.
   */
  async freezeLineExpansion(
    internalOrderId: string,
    expansion: LineExpansion
  ): Promise<LineExpansion> {
    const rows = (await this.repository.query(
      `UPDATE "order_records" SET "lineExpansion" = $2::jsonb
        WHERE "internalOrderId" = $1 AND "lineExpansion" IS NULL
        RETURNING "lineExpansion"`,
      [internalOrderId, JSON.stringify(expansion)]
    )) as unknown[];
    const updated = Array.isArray(rows[0]) ? (rows[0] as Record<string, unknown>[]) : rows;
    if (updated.length > 0) {
      return expansion;
    }
    const existing = (await this.repository.query(
      `SELECT "lineExpansion" FROM "order_records" WHERE "internalOrderId" = $1`,
      [internalOrderId]
    )) as { lineExpansion: unknown }[];
    return readLineExpansion(existing[0]?.lineExpansion) ?? expansion;
  }

  /**
   * Open orders per frozen version of one bundle (#3624). Reads the frozen
   * `lineExpansion` only - never the live definition - because the question is
   * "which composition does this order ship with".
   */
  async countOpenOrdersByBundleVersion(
    bundleVariantId: string
  ): Promise<{ version: number; count: number }[]> {
    const rows = (await this.repository.query(
      `SELECT (def->>'version')::int AS version, COUNT(DISTINCT rec."internalOrderId")::int AS count
         FROM "order_records" rec,
              jsonb_array_elements(COALESCE(rec."lineExpansion"->'definitions', '[]'::jsonb)) AS def
        WHERE rec."lineExpansion" @> jsonb_build_object(
                'definitions', jsonb_build_array(jsonb_build_object('variantId', $1::text)))
          AND def->>'variantId' = $1
          AND rec."cancelledAt" IS NULL
          AND (rec."fulfillmentState" IS NULL OR rec."fulfillmentState" = 'not-shipped')
        GROUP BY (def->>'version')::int
        ORDER BY version`,
      [bundleVariantId]
    )) as { version: number; count: number }[];
    return rows.map((row) => ({ version: Number(row.version), count: Number(row.count) }));
  }

  /**
   * Merge one operator edit into the overlay (#3542). THE sole writer of
   * `orderEdits`; see `order-edits.types.ts`.
   *
   * One atomic UPDATE: the sections are merged by the database against the
   * committed row (the lines section per line, so a second edit of other lines
   * keeps the first), `rev` is bumped, and for an address edit the derived
   * `shippingAddressHash` / `searchText` are restamped in the same statement.
   * Guarded on the expected `rev` and on `recordStatus = 'ready'`, so a stale
   * writer or a not-yet-resolved order affects no row - `null` is the answer, and
   * the caller re-reads to tell which.
   *
   * `orderSnapshot` is never touched: it stays the channel original.
   */
  async applyOrderEdit(input: ApplyOrderEditInput): Promise<OrderRecord | null> {
    const sections: Record<string, unknown> = {};
    if (input.address !== undefined) sections.address = input.address;
    if (input.deliveryMethod !== undefined) sections.deliveryMethod = input.deliveryMethod;
    // Replaced wholesale by the top-level `||`: a second discount never stacks (#3543).
    if (input.discount !== undefined) sections.discount = input.discount;

    let searchText: string | null = null;
    if (input.address !== undefined) {
      const current = await this.repository.findOne({
        where: { internalOrderId: input.internalOrderId },
        select: ['internalOrderId', 'orderSnapshot'],
      });
      if (current === null) return null;
      searchText = deriveOrderSearchText(
        applyOrderEditsToSnapshot(current.orderSnapshot, {
          v: 1,
          rev: 0,
          address: input.address,
        }),
        { storePii: getEnvBoolean('OL_STORE_PII', true) }
      );
    }

    const rows = (await this.repository.query(
      `UPDATE "order_records"
       SET "orderEdits" = COALESCE("orderEdits", '{"v":1}'::jsonb)
             || $1::jsonb
             || jsonb_build_object('rev', COALESCE(("orderEdits"->>'rev')::int, 0) + 1)
             || CASE WHEN $2::jsonb IS NULL THEN '{}'::jsonb
                     ELSE jsonb_build_object(
                       'lines', COALESCE("orderEdits"->'lines', '{}'::jsonb) || $2::jsonb) END
             || CASE WHEN $9::jsonb IS NULL THEN '{}'::jsonb
                     ELSE jsonb_build_object(
                       'addedLines', $9::jsonb || COALESCE("orderEdits"->'addedLines', '{}'::jsonb)) END,
           "shippingAddressHash" = COALESCE($3::text, "shippingAddressHash"),
           "searchText" = COALESCE($4::text, "searchText"),
           "shippingCountry" = CASE WHEN $7::boolean THEN $8::text ELSE "shippingCountry" END,
           "updatedAt" = now()
       WHERE "internalOrderId" = $5
         AND "recordStatus" = 'ready'
         AND ($6::int IS NULL OR COALESCE(("orderEdits"->>'rev')::int, 0) = $6)
       RETURNING "internalOrderId"`,
      [
        JSON.stringify(sections),
        input.lines === undefined ? null : JSON.stringify(input.lines),
        input.address?.hash ?? null,
        searchText,
        input.internalOrderId,
        input.expectedRev,
        // B-29: the country column is derived from the shipping address like the
        // hash and the search text, so an address edit restamps it (a null
        // country is a real answer: the new address names none).
        input.address !== undefined,
        input.address === undefined ? null : normaliseCountryColumn(input.address.shipping.country),
        input.addedLines === undefined ? null : JSON.stringify(input.addedLines),
      ]
    )) as unknown;

    // TypeORM's Postgres runner answers an UPDATE as `[rows, rowCount]`, so
    // `rows.length` is always 2 and says nothing about whether the guarded
    // statement matched (E-66). The affected count is what decides.
    const affected =
      Array.isArray(rows) && typeof rows[1] === 'number'
        ? rows[1]
        : Array.isArray(rows)
          ? rows.length
          : 0;
    if (affected === 0) return null;
    const entity = await this.repository.findOne({
      where: { internalOrderId: input.internalOrderId },
    });
    return entity === null ? null : this.toDomain(entity);
  }

  /**
   * Record a source-side amendment (#2283). Narrow absolute-set on the two
   * amendment columns only, in `updateSalesDocumentBlock`'s shape: raw
   * parameterized statement, no read-modify-write, last-write-wins.
   *
   * The `IS DISTINCT FROM` guard compares ONLY `lastAmendmentChanges`, never
   * `lastAmendedAt`. Every call carries a fresh instant, so including the
   * timestamp in the comparison would make the row always look changed and the
   * guard would suppress nothing — the caller's `changes.length > 0` gate is the
   * primary suppressor, and this is the second line of defence against a source
   * that re-reports the SAME amendment on every poll (which is the steady state
   * for as long as the amended snapshot is what we hold).
   *
   * `$1::jsonb` is explicit because the binder cannot infer the type of a
   * parameter that appears only inside `IS DISTINCT FROM`.
   */
  async recordAmendment(
    internalOrderId: string,
    observedAt: Date,
    changes: OrderAmendmentChange[]
  ): Promise<void> {
    await this.repository.query(
      `UPDATE "order_records"
          SET "lastAmendmentChanges" = $1::jsonb,
              "lastAmendedAt" = $2,
              "updatedAt" = now()
        WHERE "internalOrderId" = $3
          AND "lastAmendmentChanges" IS DISTINCT FROM $1::jsonb`,
      [JSON.stringify(changes), observedAt, internalOrderId]
    );
  }

  /**
   * Distinct order-native currencies already ingested (#2124), for the
   * reporting-currency coverage advisory.
   *
   * Reads `orderSnapshot.totals.currency` because `order_records` carries no
   * native currency column yet (#1985 — deliberately not depended on); once it
   * does this collapses to `SELECT DISTINCT "currency" FROM "order_records"`.
   * The `jsonb_typeof(...) = 'string'` guard mirrors {@link TOTAL_EXPR}'s
   * numeric guard: a malformed value yields NULL and is filtered out rather
   * than failing the whole read, and the migration's expression index uses the
   * identical form so the planner can still use it.
   *
   * Quoted camelCase identifiers on purpose — no TypeORM `namingStrategy` is
   * configured anywhere in the repo, so `order_snapshot` would error at runtime.
   */
  async listDistinctNativeCurrencies(): Promise<string[]> {
    const rows = (await this.repository.query(
      `SELECT DISTINCT c AS currency
       FROM (
         SELECT ${OrderRecordRepository.NATIVE_CURRENCY_EXPR} AS c
         FROM "order_records" rec
       ) t
       WHERE c IS NOT NULL`
    )) as unknown;

    if (!Array.isArray(rows)) {
      return [];
    }

    // `SELECT DISTINCT` already de-duplicates; the Set keeps the "set, not
    // list" contract true independently of what the driver hands back.
    return [
      ...new Set(
        rows
          .map((row) => (row as { currency?: unknown }).currency)
          .filter((value): value is string => typeof value === 'string')
      ),
    ];
  }

  /**
   * Record a TERMINAL stamp answer (#2125). Same conditional-write shape as
   * {@link claimFxIntentIfAbsent}: `reportingCurrency: IsNull()` is what makes it
   * unable to touch a row that already carries a figure. Writes `fxStampedAt`
   * alone, which the `ck_order_records_fx_group` CHECK's first arm permits (it
   * constrains only the three figure columns).
   *
   * It does NOT also require `fxStampedAt IS NULL`, and that is deliberate
   * (#2135 review, finding 1): the sweep re-admits a terminal-but-figureless row
   * once its marker ages past the cooldown, and a re-answer must move the marker
   * forward or the row would be retried on every tick from then on. The
   * immutability that matters is the FIGURE's, and that is the predicate above -
   * a stamped row is untouchable here regardless of the timestamp.
   */
  async markFxTerminal(internalOrderId: string, fxStampedAt: Date): Promise<boolean> {
    const result = await this.repository.update(
      { internalOrderId, reportingCurrency: IsNull() },
      { fxStampedAt }
    );
    return (result.affected ?? 0) > 0;
  }

  /**
   * One bounded page of unanswered FX rows for the reconcile sweep (#2125).
   *
   * `select`-narrowed to the primary key: the sweep hands each id straight back
   * to `stamp()`, which re-reads the record anyway, so hydrating snapshots here
   * would pull a page of JSONB for nothing. Ordered NEWEST FIRST so that when
   * the frontier is larger than one page, the orders an operator is most likely
   * to be looking at are answered first.
   */
  async findUnstampedFxOrderIds(
    sourceConnectionId: string,
    options: { limit: number; createdSince: Date; terminalRetryBefore: Date }
  ): Promise<string[]> {
    // TWO branches, OR'd (TypeORM renders an array of `where` objects as OR).
    // `reportingCurrency IS NULL` is in BOTH and is the invariant: a row that
    // carries a figure is never re-entered, so the stamp stays immutable. The
    // second branch is the cooldown re-admission (#2135 review, finding 1) - a
    // terminal answer older than `terminalRetryBefore` that still produced no
    // figure gets one more attempt, which is what makes `no-rate-source` and a
    // throttle-induced `unsupported-pair` recoverable instead of permanent.
    const common = {
      sourceConnectionId,
      reportingCurrency: IsNull(),
      createdAt: MoreThanOrEqual(options.createdSince),
    };

    const rows = await this.repository.find({
      select: { internalOrderId: true },
      where: [
        { ...common, fxStampedAt: IsNull() },
        { ...common, fxStampedAt: LessThan(options.terminalRetryBefore) },
      ],
      order: { createdAt: 'DESC' },
      take: options.limit,
    });
    return rows.map((row) => row.internalOrderId);
  }

  /**
   * Stamped-row counts per reporting currency (#2126).
   *
   * `COUNT(*)::int` rather than a bare `COUNT(*)`: node-postgres hands `bigint`
   * back as a STRING, so the cast is what keeps the port's `number` contract
   * true instead of leaking `'3947'` into a JSON response. Values are still
   * re-coerced below, so a driver that ever changes its mind cannot produce a
   * `NaN` count.
   *
   * Quoted camelCase identifiers on purpose — no TypeORM `namingStrategy` is
   * configured anywhere in the repo, so `reporting_currency` would error at
   * runtime.
   */
  async countStampedByReportingCurrency(): Promise<StampedReportingCurrencyCount[]> {
    const rows = (await this.repository.query(
      `SELECT rec."reportingCurrency" AS currency, COUNT(*)::int AS count
       FROM "order_records" rec
       WHERE rec."reportingCurrency" IS NOT NULL
       GROUP BY rec."reportingCurrency"
       ORDER BY rec."reportingCurrency" ASC`
    )) as unknown;

    if (!Array.isArray(rows)) {
      return [];
    }

    return rows
      .map((row) => row as { currency?: unknown; count?: unknown })
      .filter(
        (row): row is { currency: string; count: unknown } => typeof row.currency === 'string'
      )
      .map((row) => ({
        reportingCurrency: row.currency,
        count: Number(row.count ?? 0),
      }))
      .filter((entry) => Number.isFinite(entry.count));
  }

  async patchSnapshotTaxRates(
    internalOrderId: string,
    lineNumber: number,
    patch: { taxRate: string; taxSource: 'backfill'; taxRateReadAt: Date }
  ): Promise<void> {
    const lineNumberStr = String(lineNumber);
    await this.repository.query(
      `UPDATE "order_records"
       SET "orderSnapshot" = jsonb_set(
             jsonb_set(
               jsonb_set(
                 "orderSnapshot",
                 ARRAY['items', $1, 'taxRate'],
                 to_jsonb($2::text),
                 true
               ),
               ARRAY['items', $1, 'taxSource'],
               to_jsonb($3::text),
               true
             ),
             ARRAY['items', $1, 'taxRateReadAt'],
             to_jsonb($4::text),
             true
           )
       WHERE "internalOrderId" = $5
         AND jsonb_typeof("orderSnapshot"#>ARRAY['items', $1]) = 'object'
         AND NOT ("orderSnapshot"#>ARRAY['items', $1] ? 'taxRate')`,
      [
        lineNumberStr,
        patch.taxRate,
        patch.taxSource,
        patch.taxRateReadAt.toISOString(),
        internalOrderId,
      ]
    );
  }

  /**
   * Per-row order-native currency, guarded so a non-string `totals.currency`
   * reads as NULL instead of leaking a JSON scalar into the result set. Kept as
   * a constant because the migration's expression index must match it verbatim.
   */
  private static readonly NATIVE_CURRENCY_EXPR =
    `CASE WHEN jsonb_typeof(rec."orderSnapshot"#>'{totals,currency}') = 'string' ` +
    `THEN rec."orderSnapshot"#>>'{totals,currency}' END`;

  /**
   * Full-row upsert of the ingestion-owned columns, keyed on the primary key.
   *
   * `syncStatus` / `syncAttempts` (#2140), `fulfillmentState` (#2101),
   * `cancelledAt` (#1984), the three `salesDocument*` columns (#2100), the six
   * FX snapshot columns (#2124), the two packed columns (#2287), the two
   * amendment columns `lastAmendedAt` / `lastAmendmentChanges` (#2283) and the
   * five analytics scalars (#1985/#2832 - `placedAt` / `currency` / `taxTreatment` /
   * `totalAmount` / `totalTaxTreatment`) are deliberately outside the write set - see the
   * {@link toOrm} comments. A consequence is that the returned record reports
   * all of them as empty (`[]` / `null`) regardless of what the row holds,
   * because none of those columns was part of the statement; callers needing
   * their true value re-read via {@link findById}.
   *
   * This is the sole writer reached by `persistIncomingSnapshot`, which never
   * has a resolved analytics figure to offer (its `OrderRecord` carries the
   * four scalars at their constructor `null` default) - mapping them here
   * would NULL out whatever `upsertWithLineItems` below previously wrote on a
   * re-poll of an already-`ready` order, and leave them permanently NULL if
   * item resolution then fails, orphaning any `order_line_items` rows that
   * survive the narrower `markItemResolutionFailure` update.
   *
   * ## Source attribution is immutable at the write path (#2282, ADR-057)
   *
   * `sourceConnectionId` is INSERT-ONLY: it is absent from the `DO UPDATE` set,
   * so the first write establishes the order's origin and no later re-ingestion
   * can move it. `sourceEventId` follows the rule *same-source may advance,
   * cross-source frozen*: a write arriving from the row's own source still
   * refreshes it to the latest event id (byte-identical to the pre-#2282
   * behaviour), while a write arriving from any other connection leaves it as
   * committed.
   *
   * This is why the statement is raw SQL rather than the previous full-object
   * `save()`. `sourceConnectionId` is `uuid NOT NULL` with no DB default, so it
   * MUST be on the INSERT half and MUST NOT be on the UPDATE half - a shape
   * `save()` cannot express, and one a read-before-write cannot emulate safely
   * (see the race doctrine in {@link toOrm}). The `markCancelled` COALESCE
   * statement is the same precedent.
   *
   * The caller-side ADR-017 destination-echo guard in `OrderIngestionService`
   * stays in place as defence in depth; this makes the invariant hold for every
   * caller of the write path, not just that one.
   */
  async upsert(orderRecord: OrderRecord): Promise<OrderRecord> {
    // The write set is defined once, by `toOrm` - the parameter tuple below is
    // built from it so the two cannot drift. Every column NOT named here keeps
    // its committed value (on conflict) or its DB default (on insert):
    // `syncStatus`, `syncAttempts` (#2140), `fulfillmentState` (#2101),
    // `cancelledAt` (#1984), the three `salesDocument*` columns (#2100) and the
    // six FX snapshot columns `reportingCurrency` / `reportingTotalAmount` /
    // `exchangeRateId` / `fxRule` / `fxStampedAt` / `fxIntendedCurrency`
    // (#2124), `packedAt` / `packedByUserId` (#2287), `lastAmendedAt` /
    // `lastAmendmentChanges` (#2283), `salesDocumentBlockedAt` /
    // `salesDocumentBlockReleasedAt`, `taxRateEra`, the two `fulfillmentBlock*`
    // columns (#2396 - sole writer `updateFulfillmentBlock`; `persistOrder` runs
    // BEFORE the intercept on every ingestion, so a round-trip would null the
    // reason the previous transition wrote and then re-add none),
    // the two `destinationRoutingBlock*` columns (#2703/#2704 - sole writer
    // `updateDestinationRoutingBlock`, called by `OrderSyncService` AFTER
    // `persistOrder` on every ingestion, so a round-trip would null the reason
    // that run just wrote and then re-add none),
    // `fulfillmentRoutingSkipReason` (#3455 - sole writer
    // `updateFulfillmentRoutingSkipReason`, same reason as `fulfillmentBlock*`),
    // `orderEdits` (#3542 - sole writer `applyOrderEdit`; the overlay that keeps
    // an operator's edit alive across this very statement),
    // `omsAttention` (#2352 -
    // sole writer `updateOmsAttention`, whose whole contract is that it edits
    // ONE producer's entry; a round-trip here would drop every producer's entry
    // on every ingestion and then re-add none), and the five #1985/#2832
    // analytics scalars (`placedAt` / `currency` / `taxTreatment` /
    // `totalAmount` / `totalTaxTreatment`, which only `upsertWithLineItems` writes). Do not add one
    // of them to either half of this statement - each has a narrow, atomic
    // out-of-band writer that owns it. This list is illustrative only:
    // `fromRawRow` DERIVES the reset from the statement's write set, so it
    // does not need maintaining when a column is added.
    const entity = this.toOrm(orderRecord);
    const { sql, params, writeSet } = this.buildFrozenAttributionUpsert(entity, false);

    const rows = (await this.repository.query(sql, params)) as unknown;

    if (!Array.isArray(rows) || rows.length === 0) {
      // Unreachable: `ON CONFLICT ... DO UPDATE` always produces a row.
      throw new OrderRecordNotFoundException(orderRecord.internalOrderId);
    }

    return this.toDomain(this.fromRawRow(rows[0] as Record<string, unknown>, writeSet));
  }

  /**
   * The single frozen-attribution upsert statement, shared by BOTH writers of
   * `order_records` — {@link upsert} and {@link upsertWithLineItems}.
   *
   * There is one statement rather than two agreeing copies on purpose. The
   * defect this closes existed precisely because a second write path (#2014's
   * `upsertWithLineItems`, a full-object `save()`) appeared beside a guarantee
   * (#2282 / ADR-057) that only covered the first, and re-attributed an order
   * on re-ingestion from another connection. Duplicating the `CASE` would
   * recreate that drift one edit later, so where the two paths' write sets
   * differ the statement is PARAMETERISED, never forked.
   *
   * The invariants, identical on both paths:
   * - `sourceConnectionId` is INSERT-ONLY (absent from the `DO UPDATE` set).
   * - `sourceEventId` follows *same-source advances, cross-source frozen*.
   * - `createdAt` is never updated: it records the first write.
   *
   * `includeReadyPathColumns` adds the columns only `upsertWithLineItems`
   * resolves — the five #1985/#2832 analytics scalars and the #2599 `buyerTaxId`.
   * `persistIncomingSnapshot`, which reaches `upsert`, has no figure or resolved
   * billing address to offer yet and must not null them out. They are appended
   * after the shared tuple so the shared placeholders — including the
   * `$5::jsonb` cast — keep their positions.
   */
  private buildFrozenAttributionUpsert(
    entity: OrderRecordOrmEntity,
    includeReadyPathColumns: boolean
  ): { sql: string; params: unknown[]; writeSet: ReadonlySet<string> } {
    const insertColumns: string[] = [];
    const insertValues: string[] = [];
    const updateAssignments: string[] = [];
    const params: unknown[] = [];
    const writeSet = new Set<string>();

    /**
     * The one place a column joins the statement. Column name, value and
     * placeholder are pushed together, so the three arrays cannot fall out of
     * alignment — the previous hand-maintained parallel form needed three
     * coordinated edits per column, and an off-by-one there wrote a column
     * with the WRONG value rather than erroring.
     *
     * `cast` carries the `::jsonb` the snapshot column needs; `update` is the
     * SET-half expression, `null` for a column that is INSERT-ONLY.
     */
    const add = (
      column: string,
      value: unknown,
      options: { cast?: string; update?: string | null } = {}
    ): void => {
      params.push(value);
      insertColumns.push(`"${column}"`);
      insertValues.push(`$${params.length}${options.cast ?? ''}`);
      writeSet.add(column);
      const update =
        options.update === undefined ? `"${column}" = EXCLUDED."${column}"` : options.update;
      if (update !== null) {
        updateAssignments.push(update);
      }
    };

    // "internalOrderId" is the conflict target; updating it is meaningless.
    add('internalOrderId', entity.internalOrderId, { update: null });
    add('customerId', entity.customerId);
    // Source attribution (#2282): "sourceConnectionId" is INSERT-ONLY.
    add('sourceConnectionId', entity.sourceConnectionId, { update: null });
    // "sourceEventId" advances only when the write comes from the row's own
    // source; a cross-source write leaves it as committed.
    add('sourceEventId', entity.sourceEventId, {
      update: `"sourceEventId" = CASE
           WHEN "order_records"."sourceConnectionId" = EXCLUDED."sourceConnectionId"
             THEN EXCLUDED."sourceEventId"
           ELSE "order_records"."sourceEventId"
         END`,
    });
    // Serialized explicitly rather than relying on the driver's object
    // handling, so the jsonb column receives a document in every case.
    // #4289: once the buyer's personal data was erased, a re-ingestion must not
    // restore the source's copy. The incoming snapshot is kept for everything
    // that is not personal data (items, totals, status), and the three personal
    // keys are taken from the STORED, already-erased snapshot instead.
    // `jsonb_strip_nulls` drops a key the stored snapshot never had, so an order
    // with no billing address does not gain a phantom null one.
    add('orderSnapshot', JSON.stringify(entity.orderSnapshot ?? {}), {
      cast: '::jsonb',
      update: `"orderSnapshot" = CASE WHEN ${BUYER_DATA_GONE_SQL}
           THEN (EXCLUDED."orderSnapshot" - 'customerEmail' - 'shippingAddress' - 'billingAddress')
             || jsonb_strip_nulls(jsonb_build_object(
                  'shippingAddress', "order_records"."orderSnapshot"->'shippingAddress',
                  'billingAddress', "order_records"."orderSnapshot"->'billingAddress'))
           ELSE EXCLUDED."orderSnapshot" END`,
    });
    // #3507 G03-1 — derived from the snapshot written one line up, so it
    // belongs to the SHARED half: both paths rewrite the snapshot, so both
    // must rewrite the text, or `ON CONFLICT` keeps the previous buyer's
    // corpus (and a first INSERT keeps the column default `''`, leaving the
    // order unsearchable). `toOrm` stamping the entity is not enough on its
    // own — this statement enumerates its columns, the `buyerTaxId` trap below.
    // #3542: with an address edit on the row the stored text already carries the
    // EDITED address's name, and the incoming one is built from the channel's
    // original - so the stored value is kept. Evaluated by the database against
    // the committed row, so it cannot race the edit's own write.
    add('searchText', entity.searchText ?? '', {
      // #4289: an erased order keeps its erased (name-free) search text.
      update: `"searchText" = CASE WHEN "order_records"."orderEdits" ? 'address'
             OR ${BUYER_DATA_GONE_SQL}
           THEN "order_records"."searchText" ELSE EXCLUDED."searchText" END`,
    });
    add('recordStatus', entity.recordStatus);
    add('mappingFailureReason', entity.mappingFailureReason);
    add('dispatchByAt', entity.dispatchByAt);
    // "createdAt" is deliberately NOT updated: it records the first write.
    add('createdAt', entity.createdAt, { update: null });
    add('updatedAt', entity.updatedAt);

    if (includeReadyPathColumns) {
      add('placedAt', entity.placedAt ?? null);
      add('currency', entity.currency ?? null);
      add('taxTreatment', entity.taxTreatment ?? null);
      add('totalAmount', entity.totalAmount ?? null);
      // #2829/#2832 — same ready-path-only reasoning as `taxTreatment` above.
      add('totalTaxTreatment', entity.totalTaxTreatment ?? null);
      // #2599, and it MUST be added here rather than left to the caller's
      // `entity.buyerTaxId = ...`: this statement enumerates its columns, so a
      // column the caller stamps on the entity but never adds here is simply
      // not written. It belongs to the ready path for the same reason the four
      // scalars do — `persistIncomingSnapshot` has no resolved billing address
      // to read a tax id off, and writing it there would NULL a value a
      // previous ready-path write settled.
      add('buyerTaxId', entity.buyerTaxId ?? null, {
        // #4289: erased personal data stays erased.
        update: `"buyerTaxId" = CASE WHEN ${BUYER_DATA_GONE_SQL}
           THEN "order_records"."buyerTaxId" ELSE EXCLUDED."buyerTaxId" END`,
      });
      // #2395, added here for exactly the reason `buyerTaxId` is: this
      // statement enumerates its own columns, so a column the caller stamps on
      // the entity but never adds here is simply not written. Ready-path only -
      // `persistIncomingSnapshot` has no resolved shipping address to hash, and
      // writing it there would NULL a hash a previous ready-path write settled.
      // #3542: the hash of an operator-edited address is the writer's, not the
      // channel's - keep it while the overlay holds an address (same CASE as
      // `searchText`).
      add('shippingAddressHash', entity.shippingAddressHash ?? null, {
        update: `"shippingAddressHash" = CASE WHEN "order_records"."orderEdits" ? 'address'
           THEN "order_records"."shippingAddressHash" ELSE EXCLUDED."shippingAddressHash" END`,
      });
      // #3294, added here for the reason `buyerTaxId` and `shippingAddressHash`
      // are: this statement enumerates its own columns, so a column the caller
      // stamps on the entity but never adds here is simply not written.
      // Ready-path only, so an `awaiting_mapping` re-ingestion cannot null a
      // value a previous ready-path write settled.
      add('paymentMethod', entity.paymentMethod ?? null);
      // #4437, ready-path only for the same reason as `paymentMethod`.
      add('buyerWantsInvoice', entity.buyerWantsInvoice ?? null);
      // #3538, ready-path only for the same reason as `paymentMethod`. The text
      // is already PII-gated by the caller (null under hash-only mode) while
      // `hasBuyerNote` is always written. `buyerNoteReadAt` /
      // `buyerNoteReadByUserId` are deliberately NOT here: sole writer
      // `markBuyerNoteRead`, so a re-ingestion cannot un-read a note.
      //
      // B-5: an UNKNOWN incoming note (column NULL and no note flag - the source
      // could not read the field) must keep what is stored, otherwise a poll
      // that failed to read the note wipes a stored note, its flag and its
      // filter membership. An asserted-none ('') or a text still overwrites.
      const incomingNoteUnknown = `(EXCLUDED."buyerNote" IS NULL AND EXCLUDED."hasBuyerNote" = false)`;
      add('buyerNote', entity.buyerNote ?? null, {
        update: `"buyerNote" = CASE WHEN ${incomingNoteUnknown}
             OR ${BUYER_DATA_GONE_SQL}
           THEN "order_records"."buyerNote" ELSE EXCLUDED."buyerNote" END`,
      });
      add('hasBuyerNote', entity.hasBuyerNote ?? false, {
        update: `"hasBuyerNote" = CASE WHEN ${incomingNoteUnknown}
             OR ${BUYER_DATA_GONE_SQL}
           THEN "order_records"."hasBuyerNote" ELSE EXCLUDED."hasBuyerNote" END`,
      });
      // N-22: a DIFFERENT note text is a note the operator has not read. The
      // read marker is still not part of the write set (`markBuyerNoteRead` is
      // its sole setter); only this reset clause touches it, and only when a
      // real text replaces a different stored one, or when the source positively
      // reports NO note (N-23: the note is cleared, so a read marker on it would
      // outlive what it acknowledged). Bench acknowledgements live
      // on the fulfilment work and are untouched.
      for (const column of ['buyerNoteReadAt', 'buyerNoteReadByUserId']) {
        updateAssignments.push(`"${column}" = CASE
           WHEN EXCLUDED."buyerNote" = ''
             THEN NULL
           WHEN EXCLUDED."buyerNote" IS NOT NULL AND EXCLUDED."buyerNote" <> ''
             AND EXCLUDED."buyerNote" IS DISTINCT FROM "order_records"."buyerNote"
             THEN NULL ELSE "order_records"."${column}" END`);
      }
      // N-22: bench acknowledgements are not reset by a changed text, so the
      // instant of the change is kept for the Activity timeline. Only a text
      // replacing a different NON-EMPTY stored one counts: a note first
      // arriving (or an unknown incoming read, B-5) is not a change, and the
      // value is never written from the entity.
      add('buyerNoteChangedAt', null, {
        update: `"buyerNoteChangedAt" = CASE
           WHEN EXCLUDED."buyerNote" IS NOT NULL
             AND "order_records"."buyerNote" IS NOT NULL AND "order_records"."buyerNote" <> ''
             AND EXCLUDED."buyerNote" IS DISTINCT FROM "order_records"."buyerNote"
             THEN now() ELSE "order_records"."buyerNoteChangedAt" END`,
      });
      // B-29: derived from the shipping address, so it follows the overlay's
      // address the same way `shippingAddressHash` does.
      add('shippingCountry', entity.shippingCountry ?? null, {
        update: `"shippingCountry" = CASE WHEN "order_records"."orderEdits" ? 'address'
           THEN "order_records"."shippingCountry" ELSE EXCLUDED."shippingCountry" END`,
      });
      add('billingCountry', entity.billingCountry ?? null);
      add('buyerOrderCount', entity.buyerOrderCount ?? null);
    }

    const sql = `INSERT INTO "order_records" (
         ${insertColumns.join(', ')}
       ) VALUES (${insertValues.join(', ')})
       ON CONFLICT ("internalOrderId") DO UPDATE SET
         ${updateAssignments.join(',\n         ')}
       RETURNING *`;

    return { sql, params, writeSet };
  }

  /**
   * Project a `RETURNING *` row onto an {@link OrderRecordOrmEntity}, resetting
   * every column outside the upsert's write set to its empty default.
   *
   * The reset is the point, not tidiness. `RETURNING *` carries the row's TRUE
   * values for the out-of-band columns, whereas the pre-#2282 `save()` returned
   * only what it wrote - and {@link upsert}'s contract (repeated on the port)
   * promises callers that those columns read empty and must be re-read via
   * {@link findById}. Passing the true values through would silently change
   * what both `OrderRecordService` call sites return.
   *
   * The reset set is DERIVED, not enumerated: every mapped column of
   * `order_records` that the statement did not write is reset. A hand-kept
   * list is what let six columns brought forward from main
   * (`salesDocumentBlockedAt` / `salesDocumentBlockReleasedAt`, plus
   * `placedAt` / `currency` / `taxTreatment` / `totalAmount` / `totalTaxTreatment` on the
   * analytics-free `upsert` path) escape the guarantee the docblock states —
   * the same drift argument {@link buildFrozenAttributionUpsert} makes about
   * forked statements, one layer up. Deriving it means a column added to the
   * ORM entity is covered on the day it is added.
   *
   * Two standing assumptions, both asserted by the repository's unit spec: the
   * statement quotes PROPERTY names, so this match is sound only while no column
   * renames its database name; and the write set is the statement's own, so the
   * two can never disagree about which columns were written.
   *
   * The empty default is `null` for every column except the two `jsonb`
   * array columns whose DB default is `'[]'` (mapped in
   * {@link EMPTY_COLUMN_DEFAULTS}); a future NOT NULL column with a scalar
   * DB default would surface loudly at the domain mapping rather than
   * silently reporting a true out-of-band value.
   */
  private fromRawRow(
    row: Record<string, unknown>,
    writeSet: ReadonlySet<string>
  ): OrderRecordOrmEntity {
    const entity = Object.assign(new OrderRecordOrmEntity(), row);

    for (const property of orderRecordColumnProperties()) {
      if (writeSet.has(property)) {
        continue;
      }
      // #3542: `orderEdits` is the one non-written column that is NOT reset. It
      // is read back from the same statement's RETURNING, so it is atomic with
      // the upsert - which is what lets `persistOrder` hand ingestion the overlay
      // that applied to THIS write rather than one read a moment earlier.
      if (property === 'orderEdits' || property === 'lineExpansion') {
        continue;
      }
      entity[property] = EMPTY_COLUMN_DEFAULTS[property]?.() ?? null;
    }

    return entity;
  }

  /**
   * Upsert the order record AND replace its `order_line_items` rows in one
   * transaction (#1985). Delete-then-reinsert per order — simpler and
   * equally correct at this table's size than a diffing upsert, and avoids
   * ever leaving a stale row from a shrunk item list. Both writes go through
   * the same transactional `EntityManager`, so a failure on either side rolls
   * back both (no order_records/order_line_items desync).
   *
   * The sole writer of the five analytics scalars (#1985/#2832) - stamped onto the
   * entity here, not in the shared {@link toOrm}, because `upsert()` above
   * reaches the same conversion from `persistIncomingSnapshot`, which has no
   * resolved figure to offer yet (see its comment there).
   *
   * The order-record half is {@link buildFrozenAttributionUpsert}, the SAME
   * statement `upsert` runs, with the five scalars parameterised on. It used to
   * be a full-object `manager.save()` - the exact shape #2282 abandoned - which
   * UPDATEd `sourceConnectionId` and so let a re-ingestion from a second
   * connection silently rewrite an order's origin, bypassing a freeze the other
   * write path enforced. It runs on the transactional `EntityManager`, so the
   * upsert and the line-item replacement still commit or roll back together.
   */
  async upsertWithLineItems(
    orderRecord: OrderRecord,
    lineItems: OrderLineItemDraft[]
  ): Promise<OrderRecord> {
    const entity = this.toOrm(orderRecord);
    entity.placedAt = orderRecord.placedAt;
    entity.currency = orderRecord.currency;
    entity.taxTreatment = orderRecord.taxTreatment;
    entity.totalAmount = orderRecord.totalAmount;
    entity.totalTaxTreatment = orderRecord.totalTaxTreatment;
    // Same reason the five scalars above are stamped here rather than in the
    // shared toOrm: `upsert()` is also reached by `persistIncomingSnapshot`,
    // which has no resolved billing address to read a tax id off, so mapping
    // the column there would NULL a value a previous ready-path write settled.
    entity.buyerTaxId = orderRecord.buyerTaxId;
    // #2395 - stamped here, NOT in the shared `toOrm`, for the same
    // single-writer reason (`cancelledAt` / the `salesDocument*` columns,
    // #2100): `persistOrder` runs on EVERY ingestion, and an
    // `awaiting_mapping` re-ingestion reaching `toOrm` would write `null` over
    // a hash a previous ready-path ingestion had settled.
    entity.shippingAddressHash = orderRecord.shippingAddressHash;
    // #3294 - stamped here, NOT in the shared `toOrm`, for the same
    // single-writer reason: `persistOrder` also reaches the shared path on an
    // `awaiting_mapping` re-ingestion, which would write `null` over a value a
    // previous ready-path ingestion had settled.
    entity.paymentMethod = orderRecord.paymentMethod;
    // #4437 - same single-writer reason as `paymentMethod`.
    entity.buyerWantsInvoice = orderRecord.buyerWantsInvoice;
    // #3538 - the buyer-note columns and the derived country / order-count
    // scalars, stamped here and not in the shared `toOrm` for the same reason.
    entity.buyerNote = orderRecord.buyerNote;
    entity.hasBuyerNote = orderRecord.hasBuyerNote;
    entity.shippingCountry = orderRecord.shippingCountry;
    entity.billingCountry = orderRecord.billingCountry;
    entity.buyerOrderCount = orderRecord.buyerOrderCount;
    const { sql, params, writeSet } = this.buildFrozenAttributionUpsert(entity, true);
    const savedRecord = await this.dataSource.transaction(async (manager: EntityManager) => {
      // Same statement as `upsert`, one parameter apart (#2282): a full-object
      // `save()` here UPDATEd `sourceConnectionId` and re-attributed the order.
      const rows = (await manager.query(sql, params)) as unknown;
      if (!Array.isArray(rows) || rows.length === 0) {
        // Unreachable: `ON CONFLICT ... DO UPDATE` always produces a row.
        throw new OrderRecordNotFoundException(orderRecord.internalOrderId);
      }
      const saved = this.fromRawRow(rows[0] as Record<string, unknown>, writeSet);
      // #3588 (D27): the cost snapshot must survive this delete-then-reinsert.
      // Read the prior rows AFTER the upsert above (its row lock serialises
      // concurrent re-ingestion of this order) and BEFORE the delete.
      const priorRows = await manager.find(OrderLineItemOrmEntity, {
        where: { orderRecordId: orderRecord.internalOrderId },
      });
      const carried = carryForwardLineCosts(
        priorRows.map((row) => ({
          lineNumber: row.lineNumber,
          productId: row.productId,
          variantId: row.variantId,
          costState: row.costState,
          unitCostNet: row.unitCostNet,
          unitCostCurrency: row.unitCostCurrency,
        })),
        lineItems
      );
      await manager.delete(OrderLineItemOrmEntity, { orderRecordId: orderRecord.internalOrderId });
      if (carried.length > 0) {
        await manager.save(
          OrderLineItemOrmEntity,
          carried.map((item) => this.lineItemToOrm(orderRecord.internalOrderId, item))
        );
      }
      return saved;
    });
    return this.toDomain(savedRecord);
  }

  /**
   * Atomic per-destination upsert + append.
   *
   * Single SQL statement so concurrent workers serialize on the row's
   * exclusive write lock (no read-modify-write race). The `syncAttempts`
   * column is capped per destination using a window function: rows are
   * ranked most-recent-first within each `destinationConnectionId`, and
   * only the top N are kept. Entries are wrapped via `jsonb_build_array`
   * so the binder can't collapse object/array semantics.
   */
  async updateSyncStatus(
    internalOrderId: string,
    destinationConnectionId: string,
    status: OrderSyncStatus,
    attempt: SyncAttempt
  ): Promise<void> {
    const newStatusRow: OrderSyncStatusJson = {
      destinationConnectionId: status.destinationConnectionId,
      status: status.status,
      syncedAt: status.syncedAt?.toISOString(),
      externalOrderId: status.externalOrderId,
      externalOrderNumber: status.externalOrderNumber,
      error: status.error,
      deliveryFingerprint: status.deliveryFingerprint,
      deliveryUpdate: status.deliveryUpdate
        ? {
            outcome: status.deliveryUpdate.outcome,
            reason: status.deliveryUpdate.reason,
            detail: status.deliveryUpdate.detail,
            at: status.deliveryUpdate.at.toISOString(),
          }
        : undefined,
    };

    const newAttemptRow: SyncAttemptJson = {
      destinationConnectionId: attempt.destinationConnectionId,
      status: attempt.status,
      attemptedAt: attempt.attemptedAt.toISOString(),
      error: attempt.error,
      externalOrderId: attempt.externalOrderId,
      externalOrderNumber: attempt.externalOrderNumber,
    };

    // Raw query keeps the JSONB expression and the parameter binding explicit
    // (TypeORM's UpdateQueryBuilder set-with-function path doesn't substitute
    // named params inside the raw SQL fragment reliably across versions).
    // pg returns `[rows, affected]` for UPDATE; TypeORM forwards that shape
    // through `Repository.query`, which is typed `Promise<any>`.
    const result = (await this.repository.query(
      `
      UPDATE "order_records"
      SET
        -- syncStatus: drop any existing row for this destination, then append
        -- the new current-state row at the tail. Per-destination upsert in one
        -- expression — no race because the whole UPDATE is one statement.
        "syncStatus" = (
          SELECT COALESCE(jsonb_agg(s), '[]'::jsonb)
          FROM jsonb_array_elements("syncStatus") s
          WHERE s->>'destinationConnectionId' != $2
        ) || jsonb_build_array($3::jsonb),
        -- syncAttempts: append the new attempt, then keep only the most-recent
        -- N per destination. \`ord\` from WITH ORDINALITY = JSONB array insertion
        -- order (chronological since we always append). The window function
        -- ranks DESC within each destination so rank 1 = newest; rows above the
        -- cap drop out. Outer \`ORDER BY ord\` re-chronologises the survivors.
        "syncAttempts" = (
          SELECT COALESCE(jsonb_agg(a ORDER BY ord), '[]'::jsonb)
          FROM (
            SELECT
              a, ord,
              ROW_NUMBER() OVER (
                PARTITION BY a->>'destinationConnectionId' ORDER BY ord DESC
              ) AS recency_rank
            FROM jsonb_array_elements(
              "syncAttempts" || jsonb_build_array($4::jsonb)
            ) WITH ORDINALITY AS t(a, ord)
          ) ranked
          WHERE recency_rank <= $5
        ),
        "updatedAt" = NOW()
      WHERE "internalOrderId" = $1
      `,
      [
        internalOrderId,
        destinationConnectionId,
        JSON.stringify(newStatusRow),
        JSON.stringify(newAttemptRow),
        SYNC_ATTEMPTS_PER_DESTINATION_CAP,
      ]
    )) as unknown;

    const affected = Array.isArray(result) && typeof result[1] === 'number' ? result[1] : 0;
    if (affected === 0) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
  }

  /**
   * Convert ORM entity to domain entity
   */
  private toDomain(entity: OrderRecordOrmEntity): OrderRecord {
    // `?? []` because {@link upsert} feeds this the entity it handed `save()`,
    // whose `syncStatus` property is unset by design (#2140) - undefined on the
    // update path, where TypeORM has no RETURNING clause to fill it back in.
    // A row read from the database always carries the column (NOT NULL).
    const syncStatus: OrderSyncStatus[] = (entity.syncStatus ?? []).map((s) => ({
      destinationConnectionId: s.destinationConnectionId,
      status: s.status,
      syncedAt: s.syncedAt ? new Date(s.syncedAt) : undefined,
      externalOrderId: s.externalOrderId,
      externalOrderNumber: s.externalOrderNumber,
      error: s.error,
      deliveryFingerprint: s.deliveryFingerprint,
      deliveryUpdate: toDeliveryUpdateReport(s.deliveryUpdate),
    }));

    const syncAttempts: SyncAttempt[] = (entity.syncAttempts ?? []).map((a) => ({
      destinationConnectionId: a.destinationConnectionId,
      status: a.status,
      attemptedAt: new Date(a.attemptedAt),
      error: a.error,
      externalOrderId: a.externalOrderId,
      externalOrderNumber: a.externalOrderNumber,
    }));

    // #3542 - the overlay is merged HERE, once, so every reader of
    // `record.orderSnapshot` and of its getters sees the effective order and the
    // few that need the channel's own figures read `record.channelSnapshot`. Only
    // a `ready` record can carry edits: an `awaiting_mapping` snapshot is a raw
    // IncomingOrder whose shape the merge does not describe.
    const orderEdits = entity.recordStatus === 'ready' ? readOrderEdits(entity.orderEdits) : null;
    const effectiveSnapshot = applyOrderEditsToSnapshot(entity.orderSnapshot, orderEdits);

    return new OrderRecord(
      entity.internalOrderId,
      entity.customerId,
      entity.sourceConnectionId,
      entity.sourceEventId,
      effectiveSnapshot,
      syncStatus,
      (entity.recordStatus as OrderRecordStatus) ?? 'ready',
      entity.createdAt,
      entity.updatedAt,
      syncAttempts,
      entity.dispatchByAt,
      (entity.fulfillmentState as FulfillmentRollupState | null) ?? null,
      entity.mappingFailureReason ?? null,
      entity.placedAt ?? null,
      entity.currency ?? null,
      (entity.taxTreatment as PriceTaxTreatment | null) ?? null,
      // decimal columns arrive as strings from the pg driver — mirrors
      // ProductRepository's existing `Number(entity.price)` handling.
      entity.totalAmount !== null ? Number(entity.totalAmount) : null,
      entity.cancelledAt ?? null,
      // Coerced through the guard rather than cast: the column is a plain
      // `varchar`, so a value written by an older/newer release (or by hand)
      // must degrade to "no block" instead of reaching the UI as an unknown
      // literal the badge mapper has no label for.
      isSalesDocumentGateBlockReason(entity.salesDocumentBlockReason)
        ? entity.salesDocumentBlockReason
        : null,
      isSalesDocumentUnresolvedReason(entity.salesDocumentUnresolvedReason)
        ? entity.salesDocumentUnresolvedReason
        : null,
      entity.salesDocumentBlockDetail ?? null,
      entity.reportingCurrency ?? null,
      // `numeric` comes back from pg as a string; `Number()` per the house
      // money convention (mirrors every other decimal column in the repo).
      // Guarded so a NULL column stays `null` rather than becoming `0`.
      entity.reportingTotalAmount === null || entity.reportingTotalAmount === undefined
        ? null
        : Number(entity.reportingTotalAmount),
      entity.exchangeRateId ?? null,
      entity.fxRule ?? null,
      entity.fxStampedAt ?? null,
      entity.fxIntendedCurrency ?? null,
      entity.packedAt ?? null,
      entity.packedByUserId ?? null,
      entity.lastAmendedAt ?? null,
      // The jsonb column is written only by `recordAmendment`, which always
      // stores an array; `?? null` covers the never-amended row and a hand-edited
      // value is passed through rather than coerced - the FE renders what it
      // recognises and a change kind from a newer release must not vanish.
      entity.lastAmendmentChanges ?? null,
      entity.salesDocumentBlockedAt ?? null,
      entity.salesDocumentBlockReleasedAt ?? null,
      // Coerced through the guard rather than cast, for the same reason the two
      // reason columns above are: the column is a plain `varchar`, and a value
      // this build does not recognise must read as "no era" - i.e. the tax-rate
      // guard applies - rather than silently exempting the order from it.
      isTaxRateEra(entity.taxRateEra) ? entity.taxRateEra : null,
      // #2340 - coerced, never defaulted: an unrecognised persisted reason must
      // read as "not a hold reason" rather than becoming `operator`.
      isHoldReason(entity.activeHoldReason) ? entity.activeHoldReason : null,
      // Coerced at the mapping boundary rather than at every consumer, so an
      // entry written by a newer release and then rolled back is ABSENT from
      // the domain record instead of present-and-unrenderable. That is spec
      // §4.4 S2-5 ("an unrecognised state degrades safely") held once, and it
      // is the same call the two reason guards above make.
      readAuthorityAttentionEntries(entity.omsAttention),
      entity.buyerTaxId ?? null,
      entity.shippingAddressHash ?? null,
      (entity.totalTaxTreatment as PriceTaxTreatment | null) ?? null,
      entity.salesDocumentMatchedRuleId ?? null,
      // #3455 - coerced, never cast: an unrecognised persisted value reads as
      // "no recorded reason" rather than reaching the UI as an unknown literal.
      isFulfillmentRoutingSkipReason(entity.fulfillmentRoutingSkipReason)
        ? entity.fulfillmentRoutingSkipReason
        : null,
      // #3485 - coerced like the skip reason: a reason this build does not
      // recognise (written by a newer release, then rolled back) reads as no
      // block at all, never as an unknown literal.
      isFulfillmentBlockReason(entity.fulfillmentBlockReason)
        ? { reason: entity.fulfillmentBlockReason, detail: entity.fulfillmentBlockDetail ?? null }
        : null,
      // #3294 - coerced, never cast: a value this build does not recognise
      // (written by a newer release, then rolled back) reads as "not reported"
      // rather than reaching a consumer as an unmapped literal.
      isPaymentMethod(entity.paymentMethod) ? entity.paymentMethod : null,
      // #2703 / #2704 - coerced, never cast: the column is plain `text` with no
      // CHECK, so a reason written by a newer release and then rolled back must
      // read as "nothing recognised" rather than widening the union at runtime.
      isDestinationRoutingBlockReason(entity.destinationRoutingBlockReason)
        ? entity.destinationRoutingBlockReason
        : null,
      entity.destinationRoutingBlockDetail ?? null,
      entity.buyerNote ?? null,
      entity.hasBuyerNote ?? false,
      entity.buyerNoteReadAt ?? null,
      entity.buyerNoteReadByUserId ?? null,
      entity.shippingCountry ?? null,
      entity.billingCountry ?? null,
      entity.buyerOrderCount ?? null,
      entity.buyerNoteChangedAt ?? null,
      orderEdits === null ? null : entity.orderSnapshot,
      orderEdits,
      entity.recordStatus === 'ready' ? readLineExpansion(entity.lineExpansion) : null,
      // #3963 - coerced at the mapping boundary: an entry this build does not
      // recognise is absent, never present-and-unrenderable.
      readPaymentWriteback(entity.paymentWriteback),
      readSalesDocumentBlockParams(entity.salesDocumentBlockParams),
      entity.hiddenAt ?? null,
      entity.personalDataErasedAt ?? null,
      entity.buyerDataRedactedAt ?? null,
      readShippingNotice(entity.shippingNotice),
      entity.isGiftOrder ?? false,
      typeof entity.buyerWantsInvoice === 'boolean' ? entity.buyerWantsInvoice : null,
      Number(entity.unreadBuyerMessages ?? 0)
    );
  }

  /**
   * Convert domain entity to ORM entity
   *
   * ## Columns deliberately outside the write set
   *
   * `syncStatus`, `syncAttempts`, `fulfillmentState` and `cancelledAt` are
   * intentionally left unset below. Each is OL-owned state that no source
   * payload carries and that a dedicated narrow `UPDATE` owns; leaving the
   * property unset makes TypeORM omit the column from the generated statement
   * entirely, so the row's committed value survives untouched.
   *
   * This is not optional tidiness. `upsert()` is a single statement with no
   * per-order lock around it (webhook + reconciliation poll legitimately race
   * for the same order, per `docs/architecture-overview.md` § "Webhook =
   * trigger, poll = reconciliation backstop"), so mapping any of them lets the
   * ingestion path's in-memory value stomp what the real writer committed. A
   * read-before-write is NOT the fix - it still loses whatever commits between
   * that read and this save. Omitting the column is the only race-free option.
   *
   * - `syncStatus` / `syncAttempts` (#2140) - sole writer `updateSyncStatus`.
   *   For `syncAttempts` the wipe was irreversible: the JSONB array *is* the
   *   store, so an operator retry erased the failed -> retried -> synced
   *   narrative the activity timeline renders. For `syncStatus` it blinded
   *   every reader of the per-destination rows while the destination
   *   order-create calls run - the retry action 404s, fulfillment tracking
   *   skips the order - permanently so whenever the writeback never runs.
   *   Both rely on the column's `DEFAULT '[]'` on insert (asserted by
   *   `1833000000005-set-order-records-sync-status-default.ts`).
   * - `fulfillmentState` (#2101) - sole writer `updateFulfillmentState`, a
   *   rollup over the order's shipments. The wipe made a dispatched order
   *   reappear as not-shipped in the ship-by SLA buckets and list filter.
   * - `cancelledAt` (#1984) - sole writer `markCancelled` (COALESCE-based,
   *   atomic).
   * - The FOUR `salesDocument*` columns (#2100 / #3186) - sole writer
   *   `updateSalesDocumentBlock`, with a reason of their own on top of the
   *   shared one: `persistOrder` runs BEFORE the auto-issue gate on every
   *   ingestion, so round-tripping them here would null the columns and then
   *   immediately re-set them - a visible flicker for any concurrent read, and
   *   a stomp against a reason a peer transition just wrote. The fourth,
   *   `salesDocumentMatchedRuleId` (#3186), moves in the SAME statement as the
   *   other three for the identical reason, even though it can be non-null
   *   while the block reason is null (a rule decided the kind; nothing is
   *   currently blocking issuance).
   * - The two `destinationRoutingBlock*` columns (#2703/#2704) - sole writer
   *   `updateDestinationRoutingBlock`. Same hazard as the `salesDocument*` and
   *   `fulfillmentBlock*` pairs above: `OrderSyncService` writes the reason
   *   AFTER `persistOrder` on every ingestion, so round-tripping would null
   *   what that same run just decided.
   * - `omsAttention` (#2352) - sole writer `updateOmsAttention`. It carries the
   *   sharpest version of the same hazard: the column is an ARRAY shared by
   *   three unrelated producers, and its writer's entire contract is that it
   *   edits exactly ONE producer's entry. Round-tripping it here would drop
   *   every producer's entry on every ingestion and re-add none of them, so a
   *   reservation shortfall would silently disappear the next time the order
   *   was re-polled - and nothing would ever put it back, because the ledger
   *   only writes when its own answer CHANGES.
   * - The six FX snapshot columns (#2124) - sole writers `claimFxIntentIfAbsent`
   *   + `stampFxIfAbsent` (both guarded, both single-statement). Mapping them
   *   here would let a re-poll of an already-stamped order overwrite a
   *   REPORTED FINANCIAL FIGURE with the ingestion path's in-memory `null`.
   * - `packedAt` / `packedByUserId` (#2287) - sole writers {@link markPacked} +
   *   {@link clearPacked} (both guarded, both single-statement). No order source
   *   reports whether an operator packed a box, so the ingestion path's value is
   *   always `null`; mapping them here would silently un-pack an order on every
   *   re-poll, and the operator would have no way to tell the un-pack from a
   *   colleague's deliberate one.
   *
   * - `activeHoldReason` (#2340) - sole writer
   *   `OrderHoldProjectionRepository.setActiveHoldReason`, reached from
   *   `OrderHoldService.place`/`.release` and the `orders.holds.reconcile`
   *   repair. Same shared reason, with the `salesDocument*` sharpening: an
   *   ingestion carries no hold knowledge at all, so round-tripping it would
   *   null a peer's reason on every re-poll and leave the order reading `ready`
   *   while a hold is open. **It is excluded from `upsert()`'s raw column tuple
   *   too** - the `toOrm` exclusion alone is only half the job there.
   * - `buyerNoteChangedAt` (N-22) - written only by the upsert's CASE clause.
   * - `buyerNoteReadAt` / `buyerNoteReadByUserId` (#3538) - sole writer
   *   {@link markBuyerNoteRead} (guarded fill-once). Ingestion carries no read
   *   knowledge, so round-tripping them would un-read the note on every re-poll.
   *   The other buyer-note columns (`buyerNote`, `hasBuyerNote`, the two
   *   countries, `buyerOrderCount`) are ready-path-only like `paymentMethod`.
   * - `lastAmendedAt` / `lastAmendmentChanges` (#2283) - sole writer
   *   {@link recordAmendment}. The sharpest case of the shared reason: the write
   *   is triggered BY an ingestion, from a diff taken against the snapshot this
   *   very upsert is about to overwrite, so mapping them here would have the
   *   detecting re-poll erase its own finding. No source payload carries them
   *   either - they are OpenLinker's observation, not the source's report.
   * - `orderEdits` (#3542) - sole writer `applyOrderEdit`. The operator's edit
   *   lives in this column precisely because ingestion rewrites `orderSnapshot`
   *   wholesale; mapping it here would let a re-poll write the ingestion path's
   *   in-memory `null` over it. For the same reason `orderSnapshot` below is
   *   mapped from `channelSnapshot`, never from the effective view.
   * - The five analytics scalars (#1985/#2832) - `placedAt` / `currency` /
   *   `taxTreatment` / `totalAmount` / `totalTaxTreatment` - are mapped by {@link upsertWithLineItems}
   *   directly, NOT here, because this shared conversion also backs
   *   `upsert()`, reached by `persistIncomingSnapshot` with no resolved figure
   *   to offer. Mapping them in this shared method would NULL an
   *   already-`ready` order's analytics figures on every re-poll, and leave
   *   them permanently NULL once item resolution starts failing (see
   *   `upsert()`'s own comment).
   *
   * ## The insert-only column
   *
   * `sourceConnectionId` IS assigned here, but it is insert-only at the
   * statement level (#2282): {@link upsert} places it on the INSERT half and
   * omits it from `DO UPDATE`. It cannot simply be left unset like the columns
   * above, because it is `uuid NOT NULL` with no DB default and so must be
   * present on a first write.
   *
   * Before adding an assignment here, ask which out-of-band writer owns that
   * column: #2101 excluded only `fulfillmentState` and left the two columns
   * with the identical defect assigned three lines above its own comment,
   * which is what #2140 then had to fix.
   */
  private toOrm(orderRecord: OrderRecord): OrderRecordOrmEntity {
    const entity = new OrderRecordOrmEntity();
    entity.internalOrderId = orderRecord.internalOrderId;
    entity.customerId = orderRecord.customerId;
    entity.sourceConnectionId = orderRecord.sourceConnectionId;
    entity.sourceEventId = orderRecord.sourceEventId;
    // The CHANNEL snapshot, never the effective one (#3542): writing the merged
    // view back would persist an operator edit into the channel original, where
    // the next re-ingestion would treat it as the source's own words.
    entity.orderSnapshot = orderRecord.channelSnapshot;
    entity.recordStatus = orderRecord.recordStatus;
    entity.mappingFailureReason = orderRecord.mappingFailureReason;
    entity.dispatchByAt = orderRecord.dispatchByAt;
    // #3527 — recomputed on EVERY write from the snapshot this same call maps,
    // never round-tripped from a prior value: there is no separate writer to
    // forget, because the snapshot it derives from is itself rewritten whole
    // on every ingestion. See `deriveOrderSearchText`'s own docblock.
    //
    // #3507 G03-14 — the PII mode is read HERE, at the call site, so the
    // domain function stays pure. `getEnvBoolean('OL_STORE_PII', true)` is the
    // same flag-and-default `getPiiConfig().storePii` resolves, but without
    // `getPiiConfig()`'s throw on an unset `OL_PII_HASH_SALT` — that throw is
    // unrelated to this flag and would fail every order write on an install
    // that never configured a salt (the `routing-ship-to.types.ts` /
    // `OrderIngestionService` precedent).
    entity.searchText = deriveOrderSearchText(orderRecord.channelSnapshot, {
      storePii: getEnvBoolean('OL_STORE_PII', true),
    });
    // The five analytics scalars (#1985/#2832) are deliberately NOT mapped here -
    // see the class comment above and `upsertWithLineItems`, their sole writer.
    // The six FX snapshot columns (#2124) are deliberately NOT mapped here,
    // for the strongest version of the reason documented above for
    // `fulfillmentState` / `cancelledAt` / `salesDocument*`: this is a
    // full-row save() on an update-or-create ingestion path, so mapping them
    // would let a re-poll of an already-stamped order write the ingestion
    // path's in-memory `null` over a REPORTED FINANCIAL FIGURE. Leaving the
    // properties unset makes TypeORM omit the columns from the generated
    // UPDATE entirely. `claimFxIntentIfAbsent` + `stampFxIfAbsent` (both
    // guarded, both single-statement) are their only writers.
    entity.createdAt = orderRecord.createdAt;
    entity.updatedAt = orderRecord.updatedAt;
    return entity;
  }

  /**
   * Convert a derived {@link OrderLineItemDraft} to its ORM entity for
   * insertion. `id`/`createdAt` are left for TypeORM to generate.
   */
  private lineItemToOrm(orderRecordId: string, item: OrderLineItemDraft): OrderLineItemOrmEntity {
    const entity = new OrderLineItemOrmEntity();
    entity.orderRecordId = orderRecordId;
    entity.lineNumber = item.lineNumber;
    entity.productId = item.productId;
    entity.variantId = item.variantId;
    entity.quantity = item.quantity;
    entity.unitPrice = item.unitPrice;
    entity.sourceConnectionId = item.sourceConnectionId;
    entity.placedAt = item.placedAt;
    // #2250 — transcribed verbatim from the snapshot line. This writer owns the
    // whole row (delete-then-reinsert per order), so there is no second writer
    // for these three to race with.
    entity.taxRate = item.taxRate;
    entity.taxSource = item.taxSource;
    entity.taxRateReadAt = item.taxRateReadAt;
    // #3588 - the snapshot, already reconciled with any prior row.
    entity.costState = item.cost.costState;
    entity.unitCostNet = item.cost.unitCostNet;
    entity.unitCostCurrency = item.cost.unitCostCurrency;
    return entity;
  }
}

/**
 * Coerce a persisted delivery-relay report (#4195). An unrecognised outcome
 * reads as absent rather than being surfaced as something this build cannot
 * describe, and a malformed instant is dropped with it.
 */
function toDeliveryUpdateReport(
  json: OrderSyncStatusJson['deliveryUpdate']
): OrderDeliveryUpdateReport | undefined {
  if (!json || !isOrderDeliveryUpdateOutcome(json.outcome)) {
    return undefined;
  }
  const at = new Date(json.at);
  if (Number.isNaN(at.getTime())) {
    return undefined;
  }
  return {
    outcome: json.outcome,
    ...(isOrderDeliveryRefusalReason(json.reason) ? { reason: json.reason } : {}),
    ...(json.detail ? { detail: json.detail } : {}),
    at,
  };
}
