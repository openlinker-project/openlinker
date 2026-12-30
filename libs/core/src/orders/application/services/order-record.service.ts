/**
 * Order Record Service
 *
 * Service for persisting order records with PII-aware snapshot handling.
 * Creates order snapshots that respect OL_STORE_PII configuration, allowing
 * retry/debug without re-polling source systems.
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderRecordService}
 */
import type { DisplayStatusKind } from '../../domain/types/display-status.types';
import type { OrderActivity } from '../../domain/types/order-activity.types';
import type { LineExpansion } from '@openlinker/core/products';
import { Injectable, Inject } from '@nestjs/common';
import type { ObservedSourcePaymentMethod } from '../../domain/types/observed-source-payment-method.types';
import {
  buildPaymentMethodFillPatch,
  normalizeSourcePaymentMethodKey,
} from '../../domain/types/payment-method-map.types';
import { PAYMENT_METHOD, type PaymentMethod } from '../../domain/types/payment-method.types';
import { normalizeDeliveryTime } from '../../domain/types/order-delivery-window.types';
import type { Order, OrderDispatchWindow } from '../../domain/types/order.types';
import type { DeliveryCountryFact } from '../../domain/types/delivery-country-facts.types';
import { checkPaymentFactsConsistency } from '../../domain/types/payment-facts-consistency.types';
import { encodeBuyerTaxIdColumn, readBuyerTaxId } from '../../domain/types/buyer-tax-id.types';
import {
  encodeBuyerNoteColumn,
  hasBuyerNoteText,
  normaliseCountryColumn,
} from '../../domain/types/buyer-note.types';
import type { HeldOrderRef } from '../../domain/ports/order-record-repository.port';
import { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import { OrderLineItemRepositoryPort } from '../../domain/ports/order-line-item-repository.port';
import { OrderCancellationSignalRepositoryPort } from '../../domain/ports/order-cancellation-signal-repository.port';
import { OrderRecord } from '../../domain/entities/order-record.entity';
import type { OrderSyncStatus, SyncAttempt } from '../../domain/types/order-sync.types';
import type { IOrderRecordService } from '../interfaces/order-record.service.interface';
import type { IncomingOrder } from '../../domain/types/incoming-order.types';
import { OrderRecordNotFoundException } from '../../domain/exceptions/order-record-not-found.exception';
import { NoBuyerNoteException } from '../../domain/exceptions/no-buyer-note.exception';
import type {
  FailedSyncValueSummary,
  OrderHealthSummaryFilters,
  OrderRecordFilters,
  OrderRecordPagination,
  OrderRecordStatus,
  PaginatedOrderRecords,
  SalesDocumentMatchedRuleWrite,
} from '../../domain/types/order-record.types';
import type { FulfillmentRollupState } from '../../domain/types/order-fulfillment.types';
import type { FulfillmentBlock, FulfillmentBlockReason } from '@openlinker/core/fulfillment';
import type { FulfillmentRoutingSkipReason } from '../../domain/types/fulfillment-routing-eligibility.types';
import type {
  AuthorityAttentionOutcome,
  AuthorityAttentionProducer,
} from '@openlinker/core/fulfillment-authority';
import type { DestinationRoutingBlock } from '../../domain/types/destination-routing-block.types';
import { IAutomationTriggerEmissionService } from '@openlinker/core/automation';
import { AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN } from '@openlinker/core/automation';
import { redactAddress } from '../../domain/order-address-redaction';
import { MIN_BUYER_DATA_RETENTION_DAYS } from '../../domain/types/order-buyer-data-retention.types';
import type { OrderAmendmentChange } from '../../domain/order-amendment-diff';
import { SALES_DOCUMENT_MARKET_DISCOVERY_WINDOW_DAYS } from '@openlinker/core/sales-documents';
import type {
  SalesDocumentBlock,
  SalesDocumentMarketDiscovery,
} from '@openlinker/core/sales-documents';
import type {
  HourlyTrendPoint,
  SalesAnalyticsFilters,
  SalesAndChannelAnalytics,
} from '../../domain/types/order-sales-analytics.types';
import type {
  OrderPipelineSummary,
  OrderPipelineSummaryFilters,
} from '../../domain/types/order-pipeline.types';
import { getPiiConfig, hashAddress, normalizeAddress } from '@openlinker/shared/config';
import { Logger } from '@openlinker/shared/logging';
import {
  REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN,
  type IReportingCurrencySettingsService,
} from '@openlinker/core/currency';
import { IOrderFxStampService } from '../interfaces/order-fx-stamp.service.interface';
import {
  ORDER_FX_STAMP_SERVICE_TOKEN,
  ORDER_LINE_ITEM_REPOSITORY_TOKEN,
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN,
} from '../../orders.tokens';
import { deriveOrderAnalyticsScalars, deriveOrderLineItems } from '../../domain/order-analytics-projection';
import type { LineCostCandidate } from '../../domain/order-line-cost-snapshot';
import { buildOrderAutomationFacts } from '../../domain/order-automation-facts-projection';
import {
  buildHourlyTrend,
  buildSalesAndChannelAnalytics,
} from '../../domain/order-sales-aggregation';
import { buildTopProducts } from '../../domain/top-products-aggregation';
import { buildVariantSales } from '../../domain/variant-sales-aggregation';
import type { ApplyOrderEditInput } from '../../domain/types/order-edits.types';
import type {
  TopProductFilters,
  TopProductsResult,
  VariantSalesResult,
} from '../../domain/types/top-products.types';
import type {
  CoverageDetectionPagination,
  PaginatedCurrencyMismatchOrders,
  PaginatedProductMatchingErrorOrders,
  CoverageConnectionAggregateRow,
} from '../../domain/types/coverage-detection.types';

/** One day in milliseconds, for the market-discovery window arithmetic (#2518). */
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** Cap on remembered contradictory-payment-facts warnings per process (#3294). */
const PAYMENT_FACTS_WARNED_ORDERS_MAX = 5000;
/** Orders one map entry fills per save (#3775); the rest fill on their next sync. */
const PAYMENT_METHOD_FILL_LIMIT = 1000;

@Injectable()
export class OrderRecordService implements IOrderRecordService {
  private readonly logger = new Logger(OrderRecordService.name);

  /**
   * Orders already warned about for contradictory payment facts (#3294), so a
   * repeat ingestion logs at debug instead of warn. Bounded so a long-running
   * process cannot grow it without limit; evicting the oldest entry only costs
   * one more warn for that order.
   */
  private readonly paymentFactsWarnedOrderIds = new Set<string>();

  constructor(
    @Inject(ORDER_RECORD_REPOSITORY_TOKEN)
    private readonly repository: OrderRecordRepositoryPort,
    @Inject(ORDER_FX_STAMP_SERVICE_TOKEN)
    private readonly fxStamp: IOrderFxStampService,
    @Inject(ORDER_LINE_ITEM_REPOSITORY_TOKEN)
    private readonly lineItemRepository: OrderLineItemRepositoryPort,
    @Inject(REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN)
    private readonly reportingCurrencySettings: IReportingCurrencySettingsService,
    @Inject(AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN)
    private readonly automationEmission: IAutomationTriggerEmissionService,
    @Inject(ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN)
    private readonly cancellationSignalRepository: OrderCancellationSignalRepositoryPort
  ) {}

  private rememberPaymentFactsWarning(orderId: string): void {
    if (this.paymentFactsWarnedOrderIds.size >= PAYMENT_FACTS_WARNED_ORDERS_MAX) {
      // A Set iterates in insertion order, so the first key is the oldest.
      for (const oldest of this.paymentFactsWarnedOrderIds) {
        this.paymentFactsWarnedOrderIds.delete(oldest);
        break;
      }
    }
    this.paymentFactsWarnedOrderIds.add(orderId);
  }

  private async countBuyerOrders(order: Order, now: Date): Promise<number | null> {
    if (!order.customerId) {
      return null;
    }
    try {
      // B-7: the order's OWN stable instant. `placedAt ?? now` made a source
      // without `placedAt` (WooCommerce) count every later order and grow on
      // each re-import. First-seen time (the stored record's `createdAt`) never
      // moves; `now` is only right for an order never seen before.
      const existing = order.placedAt ? null : await this.repository.findById(order.id);
      const instant = order.placedAt ?? existing?.createdAt ?? now;
      return await this.repository.countEarlierOrdersForCustomer(
        order.customerId,
        order.id,
        instant
      );
    } catch (error) {
      this.logger.warn(
        `Could not count earlier orders for customer ${order.customerId} on order ${order.id}; ` +
          `buyerOrderCount stays unknown: ${(error as Error).message}`
      );
      return null;
    }
  }

  /**
   * The PII mode for one order write. An order whose buyer data was already
   * removed because its source's retention period passed (#4178) is written as
   * under `OL_STORE_PII=false`, so a re-import never restores what was removed.
   *
   * The lookup is skipped for an order placed within the last day: removal
   * needs the order's anchor (ship-by, else placement, else first sight) to be
   * older than a retention period, and no source may declare one shorter than
   * a day (`MIN_BUYER_DATA_RETENTION_DAYS`), so such an order cannot have been
   * redacted. That keeps the extra read off the common path of a fresh order.
   */
  private async resolvePiiConfig(
    internalOrderId: string,
    placedAt: Date | string | undefined,
  ): Promise<ReturnType<typeof getPiiConfig>> {
    const piiConfig = getPiiConfig();
    if (!piiConfig.storePii) {
      return piiConfig;
    }
    const placedMs = placedAt === undefined ? Number.NaN : new Date(placedAt).getTime();
    if (!Number.isNaN(placedMs) && Date.now() - placedMs < MIN_BUYER_DATA_RETENTION_DAYS * MILLISECONDS_PER_DAY) {
      return piiConfig;
    }
    const redacted = await this.repository.isBuyerDataRedacted(internalOrderId);
    return redacted ? { ...piiConfig, storePii: false } : piiConfig;
  }

  /**
   * Persist order record with PII-aware snapshot
   *
   * Creates a snapshot of the order that respects OL_STORE_PII configuration.
   * If PII storage is disabled, sensitive fields (email, names, addresses) are
   * nulled out in the snapshot.
   *
   * @param order - Unified order with internal IDs
   * @param sourceConnectionId - Source connection ID (where order originated)
   * @param sourceEventId - Optional source event ID
   */
  countOrdersForSkusSince(skus: readonly string[], since: Date): Promise<number> {
    return this.repository.countOrdersMatchingSearchSince(skus, since);
  }

  async persistOrder(
    order: Order,
    sourceConnectionId: string,
    sourceEventId: string | null = null,
    sourceExternalUrl: string | null = null,
    lineCostCandidates: ReadonlyMap<string, LineCostCandidate> = new Map()
  ): Promise<OrderRecord> {
    const piiConfig = await this.resolvePiiConfig(order.id, order.placedAt);
    const now = new Date();

    // Create PII-aware order snapshot
    const deliveryTime = normalizeDeliveryTime(order.deliveryTime);
    const orderSnapshot: Record<string, unknown> = {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      customerId: order.customerId,
      items: order.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        price: item.price,
        sku: item.sku,
        // Conditional spread keeps the snapshot key absent (not `undefined`)
        // when the source did not supply the field — the snapshot is a
        // stable JSON contract surfaced to the FE, so present-only keys keep
        // the wire shape clean and let consumers tell "missing" from "blank".
        ...(item.name !== undefined && { name: item.name }),
        ...(item.imageUrl !== undefined && { imageUrl: item.imageUrl }),
        // #2054/#2254 - the per-line tax fields. This projection is an
        // ALLOWLIST, and it is the WRITER half of the pair `readItems`
        // (`orderFromReadySnapshot`) reads back. Omitting them here loses the
        // settled rate at persistence time, so every MANUAL issuance path
        // (`POST /invoices`, bulk issue, corrections) rehydrates a rate-less
        // order and the #2248 gate refuses it - pointing the operator at a
        // product that was already configured correctly. The auto-issue path
        // composes from the live `Order` and never reads the snapshot, which is
        // why the two paths disagree unless both allowlists name the same
        // fields. Caught end to end against a live shop, not by a unit test.
        ...(item.taxRate !== undefined && { taxRate: item.taxRate }),
        ...(item.taxRateCountry !== undefined && { taxRateCountry: item.taxRateCountry }),
        ...(item.taxSource !== undefined && { taxSource: item.taxSource }),
        ...(item.taxRateReadAt !== undefined && { taxRateReadAt: item.taxRateReadAt }),
        ...(item.taxRateChannel !== undefined && { taxRateChannel: item.taxRateChannel }),
        // #3365 - the source-reported gross unit price, and the second time
        // this exact allowlist has lost a field. The warning above was written
        // about the tax rate; it applies verbatim here, and this omission was
        // likewise caught by a live run rather than by a unit test: every spec
        // passed while a PrestaShop order reached the destination adapter with
        // no gross price and was refused for not having one it HAD reported.
        ...(item.unitPriceGross !== undefined && { unitPriceGross: item.unitPriceGross }),
        // #3929 - the third allowlist this projection has had to grow for: a
        // gift flag or multipack size dropped here is lost at persistence time
        // and every later read (hold re-check, destination mirror) sees an
        // ordinary single-unit line. Absent stays absent.
        ...(item.gift !== undefined && { gift: item.gift }),
        ...(item.packQuantity !== undefined && { packQuantity: item.packQuantity }),
      })),
      totals: order.totals,
      shippingAddress: piiConfig.storePii
        ? order.shippingAddress
        : redactAddress(order.shippingAddress),
      billingAddress: piiConfig.storePii
        ? order.billingAddress
        : redactAddress(order.billingAddress),
      // Buyer email (#948) — PII-gated + present-only. Unlike addresses (which
      // get a `[REDACTED]` placeholder via redactAddress), email is omitted
      // entirely under hash-only mode: there's no meaningful redaction of an
      // atomic identifier, and the privacy model keeps only `emailHash` on the
      // customer projection. Needed for the Generate-Label recipient.
      ...(piiConfig.storePii &&
        order.customerEmail !== undefined && { customerEmail: order.customerEmail }),
      // Conditional spread matches the items-level precedent above: keep the
      // snapshot key absent (not `undefined` and not `false`) when the source
      // did not supply the flag, so consumers can distinguish "Smart not
      // reported" from "Smart explicitly false".
      ...(order.deliverySmart !== undefined && { deliverySmart: order.deliverySmart }),
      ...(order.fulfilledBySource !== undefined && {
        fulfilledBySource: order.fulfilledBySource,
      }),
      ...(order.paymentStatus !== undefined && { paymentStatus: order.paymentStatus }),
      // How the buyer pays (#3294) - present-only like paymentStatus, and NOT
      // PII (a closed four-value vocabulary), so it is kept in both PII modes.
      ...(order.paymentMethod !== undefined && { paymentMethod: order.paymentMethod }),
      // The source's own gateway id (#3774) - present-only and NOT PII (a technical
      // module/gateway name); the discovery read groups on it.
      ...(order.sourcePaymentMethod !== undefined && {
        sourcePaymentMethod: order.sourcePaymentMethod,
      }),
      // Its display name (#3775) - same present-only, non-PII treatment.
      ...(order.sourcePaymentMethodLabel !== undefined && {
        sourcePaymentMethodLabel: order.sourcePaymentMethodLabel,
      }),
      // Whether the buyer asked for an invoice (#4437) - present-only, not PII.
      ...(order.buyerWantsInvoice !== undefined && { buyerWantsInvoice: order.buyerWantsInvoice }),
      // Marketplace-sourced COD collect amount (#1435) — present-only, like
      // paymentStatus. Read back by `OrderRecord.codToCollect` for the dispatch
      // COD gate; absent for prepaid orders and sources that don't expose it.
      ...(order.codToCollect !== undefined && { codToCollect: order.codToCollect }),
      // Dispatch (ship-by) window carried through for fidelity; the scalar
      // deadline is denormalized to the `dispatchByAt` column below (#927).
      ...(order.dispatchTime !== undefined && { dispatchTime: order.dispatchTime }),
      // Delivery promise (#4663): snapshot only, read back by `OrderRecord.deliverBy`.
      ...(deliveryTime !== undefined && { deliveryTime }),
      // Buyer-placed-on-marketplace time (#926) — absent when the source didn't
      // expose one. Conditional spread keeps the key off the snapshot rather
      // than emitting `undefined`.
      ...(order.placedAt !== undefined && { placedAt: order.placedAt.toISOString() }),
      // Source-side delivery method + pickup point (#952) — present-only, like
      // deliverySmart/dispatchTime. NOT PII-gated: a carrier method id/name and a
      // public locker code aren't personal data (the locker's address is folded
      // into the PII-gated shippingAddress). Needed by the order-detail Delivery
      // panel, the Generate-Label paczkomat pre-fill, and — critically —
      // fulfillment routing, which keys on `shipping.methodId` (absent it, routing
      // always resolves to the omp_fulfilled default).
      ...(order.shipping !== undefined && { shipping: order.shipping }),
      ...(order.pickupPoint !== undefined && { pickupPoint: order.pickupPoint }),
      // Source-platform deep link (#1713) — present-only. Built by the source
      // adapter (it owns the URL scheme + base URL); the FE renders the
      // "Open order" link off this key. Absent when the source can't build one.
      ...(sourceExternalUrl !== null && { sourceExternalUrl }),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };

    // Empty: no source payload carries destination sync state, and
    // `updateSyncStatus` is the sole writer of both `syncStatus` and
    // `syncAttempts`. The upsert excludes those columns (#2140), so this empty
    // array never reaches the row - passing one here is the ingestion path
    // declining to have an opinion, not an instruction to clear.
    const syncStatus: OrderSyncStatus[] = [];

    // `fulfillmentState` is intentionally left at its constructor default:
    // it is a rollup over the order's shipments, not a source-payload field,
    // and the upsert excludes the column so a re-ingestion can't reset the
    // value the shipping context wrote out-of-band (#2101). Same for
    // `cancelledAt` (#1984), recorded below via `recordCancellationIfNeeded`.

    // Order analytics read-model scalars (#1985) — denormalized alongside
    // dispatchByAt above, from the same already-resolved Order. See ADR-039.
    const analyticsScalars = deriveOrderAnalyticsScalars(order);

    // Contradictory payment facts (#3294): a source adapter reported a method,
    // a status and a collect amount that cannot all be true. Reported, never
    // thrown or corrected - the order is the fact, the contradiction is a
    // defect in an adapter, and refusing the order would lose a paid sale to
    // surface it. The log is what lets an operator or a maintainer find it.
    //
    // `persistOrder` runs on every poll and webhook, so a persistent adapter
    // defect would repeat the same warning for the same order on every tick and
    // bury it. The first sighting per order (per process) warns; repeats go to
    // debug.
    const paymentFactsViolations = checkPaymentFactsConsistency(order);
    if (paymentFactsViolations.length > 0) {
      const message =
        `order_payment_facts_contradictory: ingested order ${order.id} ` +
        `(source connection ${sourceConnectionId}): ${paymentFactsViolations.join(', ')} - ` +
        `paymentMethod=${order.paymentMethod ?? 'absent'} ` +
        `paymentStatus=${order.paymentStatus ?? 'absent'} ` +
        `codToCollect=${order.codToCollect === undefined ? 'absent' : 'present'}`;
      if (this.paymentFactsWarnedOrderIds.has(order.id)) {
        this.logger.debug(message);
      } else {
        this.rememberPaymentFactsWarning(order.id);
        this.logger.warn(message);
      }
    }

    // Buyer tax id (#2599) - denormalized so routing and gating never expand
    // JSONB, and so the value outlives the snapshot's PII redaction.
    //
    // PII-gated exactly like `customerEmail` above, and for the same reason: a
    // sole trader's tax id identifies a natural person, and `sanitizeAddress`
    // already drops it from the snapshot under hash-only mode. Keeping the
    // scalar would leave the one buyer identifier the redaction was meant to
    // remove. Not-stored reads back as "the source asserted nothing", which is
    // the honest answer for a deployment that chose not to keep it.
    const buyerTaxId = piiConfig.storePii
      ? encodeBuyerTaxIdColumn(readBuyerTaxId(order))
      : null;

    // Shipping-address hash (#2395) - stamped HERE, at ingestion, because this
    // is the only place the un-redacted address is still in hand.
    //
    // It must NOT be derived later by hashing the persisted snapshot: under
    // `OL_STORE_PII=false` that snapshot has already been through
    // `redactAddress`, so hashing it yields ONE hash per country, shared by
    // every order in the install - a plausible 64-hex string that groups
    // everything while looking correct. And `customer_address_projections` are
    // keyed by CUSTOMER, not by order, so they cannot answer "this order's
    // address" either.
    //
    // Deliberately NOT PII-gated, unlike its `buyerTaxId` neighbour directly
    // above - the inversion is subtle enough to state: this is a one-way hash
    // carrying no recoverable address, and it is consumed by `RoutingShipTo`'s
    // DEGRADED arm, i.e. by hash-only deployments specifically. Gating it would
    // null the value exactly on the installs the degraded arm exists to serve.
    //
    // `getPiiConfig()` is already called at the top of this method and throws
    // when `OL_PII_HASH_SALT` is unset regardless of the flag, so `hashAddress`
    // introduces no new failure mode on this path.
    const shippingAddressHash = this.deriveShippingAddressHash(order);

    // Buyer note (#3538). The text is free input that bypasses the address
    // redaction, so it follows the buyer-tax-id rule: stored only when
    // `storePii`, and read back as "not asserted" otherwise. `hasBuyerNote`
    // carries no content and is written in both modes, so every surface can say
    // a note exists without keeping it.
    const buyerNote = piiConfig.storePii ? encodeBuyerNoteColumn(order.buyerNote) : null;
    const hasBuyerNote = hasBuyerNoteText(order.buyerNote);

    // Country is not PII and survives redaction (D7); an absent address is
    // unknown, never a default.
    const shippingCountry = normaliseCountryColumn(order.shippingAddress?.country);
    const billingCountry = normaliseCountryColumn(order.billingAddress?.country);

    // How many other, earlier orders this resolved customer has (D7). Computed
    // here from OpenLinker's own records, never read from a channel; unknown
    // when the order resolved to no customer. A failed read must not lose the
    // order, so it degrades to unknown.
    const buyerOrderCount = await this.countBuyerOrders(order, now);

    const orderRecord = new OrderRecord(
      order.id,
      order.customerId || null,
      sourceConnectionId,
      sourceEventId,
      orderSnapshot,
      syncStatus,
      'ready',
      now,
      now,
      [],
      this.deriveDispatchByAt(order.dispatchTime),
      null,
      null,
      analyticsScalars.placedAt,
      analyticsScalars.currency,
      analyticsScalars.taxTreatment,
      analyticsScalars.totalAmount,
      // Params 18-34 of the positional constructor: cancelledAt, the three
      // salesDocument* reasons, the six FX snapshot columns, packedAt /
      // packedByUserId, lastAmendedAt / lastAmendmentChanges, the two
      // block-episode timestamps and taxRateEra. All default and are owned by
      // their own narrow UPDATEs; restated explicitly only because the new
      // argument sits past them.
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      // activeHoldReason (#2340) and omsAttention (#2352): projections owned by
      // their own writers, never set on the ingestion path.
      null,
      [],
      buyerTaxId,
      shippingAddressHash,
      analyticsScalars.totalTaxTreatment,
      // salesDocumentMatchedRuleId, fulfillmentRoutingSkipReason and
      // fulfillmentBlock: each owned by its own narrow writer, restated only
      // because the new argument sits past them.
      null,
      null,
      null,
      // How the buyer pays (#3294). The `'ready'` path only, like the analytics
      // scalars: an `awaiting_mapping` re-ingestion must not null a value a
      // previous ready-path write settled. Stored as reported - `null` when the
      // source said nothing - and read back as `'unknown'` in that case. The
      // source is authoritative, so a later ready re-ingestion from a source
      // that omits the field also writes `null` over an earlier value.
      order.paymentMethod ?? null,
      // destinationRoutingBlockReason / Detail: owned by their own writer.
      null,
      null,
      buyerNote,
      hasBuyerNote,
      // buyerNoteReadAt / buyerNoteReadByUserId: sole writer markBuyerNoteRead.
      null,
      null,
      shippingCountry,
      billingCountry,
      buyerOrderCount,
      // buyerNoteChangedAt .. isGiftOrder: each owned by its own writer, left
      // at the constructor default only because the new argument sits past them.
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // Whether the buyer asked for an invoice (#4437), ready path only like paymentMethod.
      order.buyerWantsInvoice ?? null
    );

    // #1985: persist the order record AND its order_line_items rows in one
    // transaction — replaces the prior line-item set for this order so a
    // re-ingested order with a changed item list never leaves stale rows.
    const lineItems = deriveOrderLineItems(order, sourceConnectionId, lineCostCandidates);
    const saved = await this.repository.upsertWithLineItems(orderRecord, lineItems);
    // #4368 - a source may only ASSERT a present, never clear one: the column's sole
    // writer is otherwise the operator's PATCH, which a re-ingestion must not undo.
    if (order.isGiftOrder === true) {
      await this.repository.setGiftOrder(saved.internalOrderId, true);
    }
    // #2282 (ADR-057): the write path freezes source attribution, so a
    // divergence between what we asked to persist and what came back means a
    // cross-source re-ingestion was refused. Warn rather than throw.
    this.warnOnAttributionDivergence(orderRecord, saved);

    // Two post-upsert writers, ONE refresh (#2125). Both write columns that
    // upsertWithLineItems() deliberately excludes from its statement, so
    // `saved` cannot reflect either of them - and running each writer's own
    // re-read in sequence would leave the record stale again, because the
    // cancellation re-read happens before the stamp lands. So each writer
    // only REPORTS whether the returned record is now behind the row, and
    // the refresh runs at most once, after both.
    const cancellationWrote = await this.recordCancellationIfNeeded(
      order.id,
      order.status === 'cancelled',
      now
    );
    const fxWrote = await this.stampFx(order.id);

    return cancellationWrote || fxWrote
      ? (await this.repository.findById(order.id)) ?? saved
      : saved;
  }

  /**
   * Stamp the order's reporting-currency figure (#2125, ADR-040), inline on the
   * ingestion path.
   *
   * NEVER FAILS THE PERSIST. `IOrderFxStampService.stamp` folds every failure
   * into its outcome (degrading to the `marketplace.order.fxStamp` retry job),
   * and the defensive catch here covers the residual case of the seam itself
   * throwing: a rate provider being unreachable must not turn a successfully
   * ingested order into a failed ingestion.
   *
   * @returns whether the returned `OrderRecord` is now behind the row's
   *   reportable FX figure, i.e. whether a refresh is owed. Only a `'stamped'`
   *   outcome qualifies: `'terminal'` and `'deferred'` leave the three figure
   *   columns NULL, exactly as `upsert()` reported them, and the operational
   *   columns they do write (`fxStampedAt`, `fxIntendedCurrency`, `fxRule`) are
   *   not the financial contract this refresh exists to keep honest.
   */
  private async stampFx(internalOrderId: string): Promise<boolean> {
    try {
      const outcome = await this.fxStamp.stamp(internalOrderId);
      return outcome.kind === 'stamped';
    } catch (error) {
      this.logger.warn(
        `FX stamp seam threw for order ${internalOrderId}; the order stays persisted and ` +
          `unstamped, and the hourly reconcile sweep will re-attempt it: ` +
          (error instanceof Error ? error.message : String(error))
      );
      return false;
    }
  }

  async persistIncomingSnapshot(
    incoming: IncomingOrder,
    internalOrderId: string,
    customerId: string | null,
    sourceConnectionId: string,
    sourceEventId: string | null
  ): Promise<OrderRecord> {
    const piiConfig = await this.resolvePiiConfig(internalOrderId, incoming.placedAt);
    const now = new Date();

    const deliveryTime = normalizeDeliveryTime(incoming.deliveryTime);
    const snapshot: Record<string, unknown> = {
      externalOrderId: incoming.externalOrderId,
      orderNumber: incoming.orderNumber,
      status: incoming.status,
      customerExternalId: incoming.customerExternalId,
      // Items are passed through verbatim — this snapshot captures the raw
      // pre-mapping incoming order for debugging and retry. Optional fields
      // (name, imageUrl) propagate automatically; when an adapter omits one,
      // the property is absent and `JSON.stringify` drops it, matching the
      // present-only wire shape `persistOrder` emits below.
      items: incoming.items,
      totals: incoming.totals,
      shippingAddress: piiConfig.storePii
        ? incoming.shippingAddress
        : redactAddress(incoming.shippingAddress),
      billingAddress: piiConfig.storePii
        ? incoming.billingAddress
        : redactAddress(incoming.billingAddress),
      // Buyer email (#948) — PII-gated + present-only; see persistOrder for the
      // omit-vs-redact rationale. For "ready" orders this awaiting_mapping
      // snapshot is overwritten by persistOrder, so this write is for
      // consistency/debugging of records still awaiting item mapping (which
      // can't generate a label yet anyway) — persistOrder is the load-bearing
      // write for the label flow.
      ...(piiConfig.storePii &&
        incoming.customerEmail !== undefined && { customerEmail: incoming.customerEmail }),
      createdAt: incoming.createdAt,
      updatedAt: incoming.updatedAt,
      metadata: incoming.metadata,
      // See `persistOrder` above for the absent-vs-false rationale.
      ...(incoming.deliverySmart !== undefined && { deliverySmart: incoming.deliverySmart }),
      ...(incoming.fulfilledBySource !== undefined && {
        fulfilledBySource: incoming.fulfilledBySource,
      }),
      ...(incoming.paymentStatus !== undefined && { paymentStatus: incoming.paymentStatus }),
      // How the buyer pays (#3294) - see persistOrder.
      ...(incoming.paymentMethod !== undefined && { paymentMethod: incoming.paymentMethod }),
      // The source's own gateway id (#3774) - see persistOrder.
      ...(incoming.sourcePaymentMethod !== undefined && {
        sourcePaymentMethod: incoming.sourcePaymentMethod,
      }),
      ...(incoming.sourcePaymentMethodLabel !== undefined && {
        sourcePaymentMethodLabel: incoming.sourcePaymentMethodLabel,
      }),
      ...(incoming.buyerWantsInvoice !== undefined && {
        buyerWantsInvoice: incoming.buyerWantsInvoice,
      }),
      // Marketplace-sourced COD collect amount (#1435) — see persistOrder.
      ...(incoming.codToCollect !== undefined && { codToCollect: incoming.codToCollect }),
      ...(incoming.dispatchTime !== undefined && { dispatchTime: incoming.dispatchTime }),
      ...(deliveryTime !== undefined && { deliveryTime }),
      // Buyer-placed-on-marketplace time (#926) — ISO string passed through verbatim.
      ...(incoming.placedAt !== undefined && { placedAt: incoming.placedAt }),
      // Source-side delivery method + pickup point (#952) — see persistOrder for
      // the present-only + non-PII rationale. Same fields, same placement.
      ...(incoming.shipping !== undefined && { shipping: incoming.shipping }),
      ...(incoming.pickupPoint !== undefined && { pickupPoint: incoming.pickupPoint }),
      // Source-platform deep link (#1713) — see persistOrder. Written here too so
      // records still awaiting item mapping carry the link before the ready-path
      // snapshot overwrites this one.
      ...(incoming.externalUrl !== undefined && { sourceExternalUrl: incoming.externalUrl }),
    };

    const orderRecord = new OrderRecord(
      internalOrderId,
      customerId,
      sourceConnectionId,
      sourceEventId,
      snapshot,
      [],
      'awaiting_mapping',
      now,
      now,
      [],
      this.deriveDispatchByAt(incoming.dispatchTime)
    );

    const saved = await this.repository.upsert(orderRecord);
    this.warnOnAttributionDivergence(orderRecord, saved);

    // No FX stamp on this path, deliberately: an `awaiting_mapping` snapshot is
    // overwritten by `persistOrder` as soon as item resolution succeeds, so
    // stamping here would be work repeated moments later for the overwhelming
    // majority of orders. An order that never leaves `awaiting_mapping` still
    // carries `totals` in this snapshot and is picked up by the reconcile sweep.
    //
    // Consume the early-cancellation signal (#2069) HERE, after the row above
    // is durably persisted, never before: a failure here leaves the signal
    // row untouched (a DELETE that throws commits nothing), so a retry — or
    // simply the next ordinary poll/webhook for this order, since this call
    // runs unconditionally on every invocation, not only the first — picks it
    // up again. Consuming before the upsert would risk losing the signal
    // forever if the upsert itself then failed. `persistOrder` never needs
    // the same check: its own `upsertWithLineItems()` excludes `cancelledAt`
    // from its column list, so whatever this write sets here survives it
    // untouched.
    const earlySignalAt = await this.cancellationSignalRepository.consume(
      sourceConnectionId,
      incoming.externalOrderId
    );
    const cancellationWrote = await this.recordCancellationIfNeeded(
      internalOrderId,
      incoming.status === 'cancelled' || earlySignalAt !== null,
      earlySignalAt ?? now
    );

    return cancellationWrote ? (await this.repository.findById(internalOrderId)) ?? saved : saved;
  }

  /**
   * Report - never refuse - an attempted change of an order's source
   * attribution (#2282).
   *
   * The write path itself is the enforcement point: `upsert` establishes
   * `sourceConnectionId` on the first write and cannot move it afterwards, so
   * the returned record carries the row's TRUE origin. When that differs from
   * what this call asked for, the caller reached the write path for an order
   * that belongs to another source - the #940 destination-echo shape, which the
   * ADR-017 guard in `OrderIngestionService` normally catches upstream. Silently
   * preserving and warn-logging is deliberate: throwing would turn a benign,
   * already-correct outcome into a failed ingestion job.
   */
  private warnOnAttributionDivergence(requested: OrderRecord, saved: OrderRecord): void {
    if (saved.sourceConnectionId === requested.sourceConnectionId) {
      return;
    }

    this.logger.warn(
      `Source attribution change refused for order ${requested.internalOrderId}: ` +
        `write from connection ${requested.sourceConnectionId} left the record ` +
        `attributed to its original source ${saved.sourceConnectionId} ` +
        `(source attribution is immutable after the first write)`
    );
  }

  /**
   * Derive the scalar ship-by deadline (`dispatchByAt`) from a dispatch window
   * (#927) — the `.to` bound. Returns `null` when absent or unparseable, so the
   * column and SLA surfaces degrade gracefully. Re-run on every persist (both
   * the `awaiting_mapping` and `ready` paths) so a re-pulled order with a
   * changed window updates the column.
   *
   * Ship-by is populated only for sources whose adapter maps a dispatch window
   * onto the incoming order (#1776): Allegro maps the per-order
   * `delivery.time.dispatch` (marketplace-authoritative); Erli DERIVES one in
   * `ErliOrderSourceAdapter.getOrder` from `purchasedAt` + the per-offer handling
   * time (read back from `GET /products/{externalId}`, falling back to the
   * connection's `defaultDispatchTime`), taking the soonest deadline across lines
   * — Polish working-day math (weekends + PL public holidays, Europe/Warsaw) — and
   * flags the window `estimated: true`. WooCommerce carries no per-order dispatch
   * deadline and OL owns no WC handling time, so its `dispatchTime` is absent and
   * ship-by stays `null` by design. The source of truth is the source adapter;
   * this method never fabricates a window.
   */
  private deriveDispatchByAt(window: OrderDispatchWindow | undefined): Date | null {
    const to = window?.to;
    if (!to) {
      return null;
    }
    const parsed = new Date(to);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  /**
   * Hash the order's shipping address (#2395) for `RoutingShipTo`'s degraded
   * arm. Field mapping mirrors `OrderCustomerProjectionUpdaterService`
   * verbatim, so the two hashes of one address agree.
   *
   * A blank or whitespace-only result is treated as `null`: a blank string is
   * itself a shared grouping key, i.e. the exact failure this column exists to
   * avoid, so it must never be forwarded as if it were a hash.
   */
  private deriveShippingAddressHash(order: Order): string | null {
    if (!order.shippingAddress) {
      return null;
    }
    const hash = hashAddress(
      normalizeAddress({
        address1: order.shippingAddress.address1,
        address2: order.shippingAddress.address2,
        city: order.shippingAddress.city,
        postcode: order.shippingAddress.postalCode,
        countryIso2: order.shippingAddress.country,
      })
    );
    return hash.trim() === '' ? null : hash;
  }

  /**
   * Durably record a cancellation observed by the ordinary ingestion path
   * (#1984) — the case where a source's order feed reports
   * `status: 'cancelled'` directly, rather than via the dedicated
   * `handleSourceCancellation` cancel-event path. Called AFTER `upsert()`
   * (never before): `upsert()` never touches `cancelledAt` (see the `toOrm`
   * comment in `OrderRecordRepository`), so this is the only writer, using
   * the same atomic, first-write-wins `markCancelled` the cancel-event path
   * uses — no read-before-write race between concurrent ingestion calls for
   * the same order (webhook + reconciliation poll can legitimately overlap).
   *
   * `upsert()`'s returned record never reflects `cancelledAt` (the column
   * was never sent to the database in that statement), so a re-fetch is
   * needed to return an accurate record when a cancellation was recorded;
   * the extra read is paid only on this rare path, not on every persist.
   *
   * REPORTS the write rather than performing the re-read itself (#2125): the
   * FX stamp is a second post-upsert writer and lands after this one, so a
   * re-read here would be immediately stale. The caller owns the single
   * refresh.
   *
   * @returns whether the returned record is now behind the row (a refresh is
   * owed): true whenever the order is cancelled, false otherwise
   */
  private async recordCancellationIfNeeded(
    internalOrderId: string,
    isCancelled: boolean,
    cancelledAt: Date
  ): Promise<boolean> {
    if (!isCancelled) {
      return false;
    }
    // The boolean from the repository says whether THIS call made the transition
    // (the public `markCancelled` relies on it to relay a cancellation once). Here
    // the answer owed to the caller is different: `upsert()`'s record never
    // carries `cancelledAt`, so it is behind the row on EVERY cancelled
    // ingestion, including a re-poll of an order that was already stamped.
    await this.repository.markCancelled(internalOrderId, cancelledAt);
    return true;
  }

  /**
   * Update sync status for a destination
   *
   * Updates the sync status for a specific destination connection after
   * order sync completes (successfully or with error).
   *
   * @param internalOrderId - Internal order ID
   * @param destinationConnectionId - Destination connection ID
   * @param status - Sync status
   */
  async updateSyncStatus(
    internalOrderId: string,
    destinationConnectionId: string,
    status: OrderSyncStatus
  ): Promise<void> {
    // The service stamps `attemptedAt` so the repository UPDATE statement
    // is purely mechanical (no clock dependency in the persistence layer).
    const attempt: SyncAttempt = {
      destinationConnectionId,
      status: status.status,
      attemptedAt: new Date(),
      error: status.error,
      externalOrderId: status.externalOrderId,
      externalOrderNumber: status.externalOrderNumber,
    };
    await this.repository.updateSyncStatus(
      internalOrderId,
      destinationConnectionId,
      status,
      attempt
    );
  }

  /**
   * Get order record by ID
   *
   * Retrieves a persisted order record for retry/debug purposes.
   *
   * @param internalOrderId - Internal order ID
   * @returns Order record or null if not found
   */
  async getOrderRecord(internalOrderId: string): Promise<OrderRecord | null> {
    return this.repository.findById(internalOrderId);
  }

  async findMany(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): Promise<PaginatedOrderRecords> {
    return this.repository.findMany(filters, pagination);
  }

  async findByIds(internalOrderIds: string[]): Promise<OrderRecord[]> {
    return this.repository.findByIds(internalOrderIds);
  }

  async getDisplayStatuses(internalOrderIds: string[]): Promise<Map<string, DisplayStatusKind>> {
    return this.repository.findDisplayStatuses(internalOrderIds);
  }

  async findInternalIdsByOrderNumber(orderNumber: string, limit = 50): Promise<string[]> {
    const trimmed = orderNumber.trim();
    if (trimmed.length === 0) return [];
    return this.repository.findInternalIdsByOrderNumber(trimmed, limit);
  }

  async updateFulfillmentState(
    internalOrderId: string,
    fulfillmentState: FulfillmentRollupState,
    options?: { readyToAnnounce?: boolean }
  ): Promise<void> {
    const enteredDelivered =
      fulfillmentState === 'delivered' && (await this.repository.enterDelivered(internalOrderId));
    await this.repository.updateFulfillmentState(internalOrderId, fulfillmentState);
    if (enteredDelivered) await this.notifyDelivered(internalOrderId);
    if (fulfillmentState !== 'dispatched' && fulfillmentState !== 'delivered') return;
    // A buyer told "your order shipped" with no tracking number gets no second
    // email once the number arrives, so a dispatched order waits for it. A
    // delivered parcel has nothing left to wait for.
    if (fulfillmentState === 'dispatched' && options?.readyToAnnounce === false) return;
    await this.notifyShippedIfPending(internalOrderId);
  }

  private async notifyDelivered(internalOrderId: string): Promise<void> {
    const record = await this.repository.findById(internalOrderId);
    if (record) await this.emitOrderTrigger('order.delivered', record, new Date());
  }

  async notifyShippedIfPending(internalOrderId: string): Promise<void> {
    try {
      if (!(await this.repository.claimShippedNotification(internalOrderId))) return;
      const record = await this.repository.findById(internalOrderId);
      if (record) {
        await this.emitOrderTrigger('order.shipped', record, new Date());
      }
    } catch (error) {
      this.logger.warn(
        `Could not announce order.shipped for ${internalOrderId}: ${(error as Error).message}`
      );
    }
  }

  async notifyOrderReceived(record: OrderRecord, receivedAt: Date): Promise<void> {
    // The fact is the BUYER placing the order, not OpenLinker reading it: the
    // retroactivity floor compares this instant with the rule's creation, so a
    // first sync of a shop's back catalogue must not read as fresh orders and
    // email every past buyer (#3554 review).
    await this.emitOrderTrigger(
      'order.received',
      record,
      record.placedAt ?? record.createdAt,
      receivedAt
    );
  }

  async notifyIngestionTransitions(
    previous: OrderRecord | null,
    record: OrderRecord,
    now: Date
  ): Promise<void> {
    // On a first ingestion the fact's instant is the order's own, like
    // `order.received`: a back catalogue synced for the first time must not
    // read as fresh payments or cancellations and email every past buyer.
    const firstSeenAt = previous ? null : (record.placedAt ?? record.createdAt);
    if (record.paymentStatus === 'paid' && previous?.paymentStatus !== 'paid') {
      await this.emitOrderTrigger('order.paid', record, firstSeenAt ?? now, now);
    }
    if (record.cancelledAt && !previous?.cancelledAt) {
      await this.emitOrderTrigger('order.cancelled', record, firstSeenAt ?? record.cancelledAt, now);
    }
  }

  async notifyDocumentIssued(internalOrderId: string, issuedAt: Date): Promise<void> {
    const record = await this.repository.findById(internalOrderId);
    if (record) {
      await this.emitOrderTrigger('order.document_issued', record, issuedAt);
    }
  }

  async markItemResolutionFailure(
    internalOrderId: string,
    input: { status: OrderRecordStatus; reason: string }
  ): Promise<void> {
    // Narrow absolute-set on recordStatus + mappingFailureReason only (#1689
    // review) — no read-modify-write, so it can't clobber a concurrent write
    // to any other column on the same row (e.g. a syncStatus update racing
    // in from OrderSyncService). Mirrors updateFulfillmentState's pattern.
    await this.repository.updateItemResolutionFailure(internalOrderId, input);
  }

  async getFailedSyncValueSummary(
    filters: OrderHealthSummaryFilters
  ): Promise<FailedSyncValueSummary> {
    return this.repository.getFailedSyncValueSummary(filters);
  }

  getActivityByConnection(
    connectionIds: readonly string[],
    timeZone: string
  ): Promise<Map<string, OrderActivity>> {
    return this.repository.findActivityByConnection(connectionIds, timeZone);
  }

  async getEarliestOrderDateByConnection(connectionIds: string[]): Promise<Map<string, Date>> {
    return this.repository.findEarliestOrderDateByConnection(connectionIds);
  }

  async listObservedSourcePaymentMethods(
    connectionId: string,
    since: Date,
    limit: number
  ): Promise<ObservedSourcePaymentMethod[]> {
    return this.repository.listObservedSourcePaymentMethods(connectionId, since, limit);
  }

  async fillUnknownPaymentMethodForKey(
    connectionId: string,
    sourcePaymentMethod: string,
    method: PaymentMethod
  ): Promise<number> {
    const key = normalizeSourcePaymentMethodKey(sourcePaymentMethod);
    if (key === '' || method === PAYMENT_METHOD.Unknown) {
      return 0;
    }
    const candidates = await this.repository.listPaymentMethodFillCandidates(
      connectionId,
      key,
      PAYMENT_METHOD_FILL_LIMIT
    );
    let filled = 0;
    for (const candidate of candidates) {
      const patch = buildPaymentMethodFillPatch(candidate, method);
      if (await this.repository.fillUnknownPaymentMethod(candidate.internalOrderId, method, patch)) {
        filled += 1;
      }
    }
    if (candidates.length === PAYMENT_METHOD_FILL_LIMIT) {
      this.logger.warn(
        `payment_method_fill_capped: ${connectionId}/${key}: filled ${filled} of the first ${PAYMENT_METHOD_FILL_LIMIT}; the rest fill on their next sync`
      );
    }
    return filled;
  }

  async countOrdersWithOmsAttention(): Promise<number> {
    return this.repository.countOrdersWithOmsAttention();
  }

  /**
   * Which markets the operator has orders from, and how many (#2518, ADR-066).
   *
   * One grouped repository read plus the window arithmetic. It writes nothing
   * and classifies nothing - see the interface for both rules. The resolved
   * window travels back with the counts so no surface has to hold its own copy
   * of the number and drift from it.
   */
  async discoverSalesDocumentMarkets(now: Date = new Date()): Promise<SalesDocumentMarketDiscovery> {
    const since = new Date(
      now.getTime() - SALES_DOCUMENT_MARKET_DISCOVERY_WINDOW_DAYS * MILLISECONDS_PER_DAY
    );
    const markets = await this.repository.countOrdersByRoutingCountrySince(since);

    return {
      windowDays: SALES_DOCUMENT_MARKET_DISCOVERY_WINDOW_DAYS,
      since: since.toISOString(),
      markets,
    };
  }

  async getDeliveryCountryFacts(
    sourceConnectionId: string,
    since: Date
  ): Promise<DeliveryCountryFact[]> {
    return this.repository.getDeliveryCountryFacts(sourceConnectionId, since);
  }

  /**
   * Durably record the instant this order was cancelled (#1984). Thin
   * pass-through to the repository's first-write-wins absolute-set — see
   * {@link OrderRecordRepositoryPort.markCancelled}.
   */
  async markCancelled(internalOrderId: string, cancelledAt: Date): Promise<boolean> {
    const transitioned = await this.repository.markCancelled(internalOrderId, cancelledAt);
    if (transitioned) {
      // The repository answers true only for the call that stamped the column,
      // so a redelivered cancel never fires the rule twice.
      const record = await this.repository.findById(internalOrderId);
      if (record) await this.emitOrderTrigger('order.cancelled', record, cancelledAt);
    }
    return transitioned;
  }

  async recordEarlyCancellationSignal(
    sourceConnectionId: string,
    externalOrderId: string,
    cancelledAt: Date
  ): Promise<void> {
    await this.cancellationSignalRepository.record(
      sourceConnectionId,
      externalOrderId,
      cancelledAt
    );
  }

  async getSalesAndChannelAnalytics(
    filters: SalesAnalyticsFilters,
    includeBackfilledPreRollout = false
  ): Promise<SalesAndChannelAnalytics> {
    // Resolved once per read, never per row (#1987 review notes) — every
    // downstream query is scoped against the SAME current-era reporting
    // currency, so a setting change mid-read can't split one response
    // across two eras.
    const currentReportingCurrency = await this.reportingCurrencySettings.resolve();

    const [dailyRows, medianOrderValue, netMedianOrderValue, unitsByConnection] =
      await Promise.all([
        this.repository.getDailyOrderAggregates(
          filters,
          currentReportingCurrency,
          includeBackfilledPreRollout
        ),
        this.repository.getMedianOrderValue(filters, currentReportingCurrency),
        this.repository.getNetMedianOrderValue(
          filters,
          currentReportingCurrency,
          includeBackfilledPreRollout
        ),
        this.lineItemRepository.getUnitsSoldByConnection(filters, currentReportingCurrency),
      ]);

    const connectionIds = [...new Set(dailyRows.map((row) => row.sourceConnectionId))];
    const earliestOrderDateByConnection = await this.getEarliestOrderDateByConnection(
      connectionIds
    );

    return buildSalesAndChannelAnalytics({
      filters,
      dailyRows,
      medianOrderValue,
      netMedianOrderValue,
      unitsByConnection,
      earliestOrderDateByConnection,
    });
  }

  async getHourlySalesTrend(filters: SalesAnalyticsFilters): Promise<HourlyTrendPoint[]> {
    const currentReportingCurrency = await this.reportingCurrencySettings.resolve();
    const rows = await this.repository.getHourlyOrderAggregates(filters, currentReportingCurrency);
    return buildHourlyTrend(filters.from, filters.to, rows);
  }

  getOrderPipelineSummary(
    filters: Partial<OrderPipelineSummaryFilters>,
    now: Date = new Date()
  ): Promise<OrderPipelineSummary> {
    const from =
      filters.from ??
      (filters.to
        ? new Date(filters.to.getTime() - MILLISECONDS_PER_DAY)
        : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())));
    const to = filters.to ?? new Date(from.getTime() + MILLISECONDS_PER_DAY);
    return this.repository.countPipeline({ from, to });
  }

  /**
   * Resolves the CURRENT system reporting currency (#2049/ADR-040 bugfix)
   * before ranking, so `revenue` sums only orders stamped in that currency —
   * an order stamped under a PREVIOUS setting is a different currency era
   * (settings changes are forward-only) and would otherwise get silently
   * summed in under an arbitrary label. See {@link
   * OrderLineItemRepositoryPort.getTopProductRanking}.
   *
   * The ranking and breakdown reads below are deliberately SEQUENTIAL, not
   * `Promise.all`-parallelised like {@link getSalesAndChannelAnalytics}'s
   * three independent reads above — `getProductChannelBreakdown` is scoped
   * to the current page's `productIds`, which only exist once the ranking
   * query has returned (#2172 review, SUGGESTION 2).
   */
  async getTopProducts(
    filters: TopProductFilters,
    includeBackfilledPreRollout = false
  ): Promise<TopProductsResult> {
    const reportingCurrency = await this.reportingCurrencySettings.resolve();
    const { rows: ranking, total } = await this.lineItemRepository.getTopProductRanking(
      filters,
      reportingCurrency,
      includeBackfilledPreRollout
    );
    const productIds = ranking.map((row) => row.productId);
    const breakdown = await this.lineItemRepository.getProductChannelBreakdown(
      productIds,
      filters,
      reportingCurrency,
      includeBackfilledPreRollout
    );

    return buildTopProducts({ ranking, total, breakdown });
  }

  /**
   * One product's sales split by variant, per channel (#2765) — see the
   * interface doc for why this is a separate, lazily-fetched drill-down
   * rather than a widening of {@link getTopProducts}'s list response.
   *
   * Unlike {@link getTopProducts}'s product-level pair, the ranking and
   * breakdown reads here are independently scoped to the SAME already-known
   * `productId` (no page-dependent id list to wait for), so they run in
   * parallel.
   */
  async getTopProductVariantSales(
    productId: string,
    filters: SalesAnalyticsFilters
  ): Promise<VariantSalesResult> {
    const reportingCurrency = await this.reportingCurrencySettings.resolve();
    const [ranking, breakdown] = await Promise.all([
      this.lineItemRepository.getVariantRanking(productId, filters, reportingCurrency),
      this.lineItemRepository.getVariantChannelBreakdown(productId, filters, reportingCurrency),
    ]);

    return buildVariantSales({ productId, ranking, breakdown });
  }

  /**
   * Data Coverage `'currency'` category drill-down (#2464/#2466) —
   * delegates the page read to {@link
   * OrderRecordRepositoryPort.findCurrencyMismatchOrders}, then enriches
   * each row with EVERY distinct product it touches (#2799, corrected per
   * #2799 review BLOCKING 1) via one batched {@link
   * OrderLineItemRepositoryPort.findProductRefsByOrderIds} call scoped to
   * just this page's order ids — never per-row, which would turn a bounded
   * page read into an N+1. The enrichment lives here rather than inside the
   * repository because `OrderRecordRepository` has no `order_line_items`
   * access of its own; this service already composes both repositories for
   * {@link buildTopProducts}, so the join belongs at the same layer.
   */
  async getCurrencyMismatchOrders(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedCurrencyMismatchOrders> {
    const page = await this.repository.findCurrencyMismatchOrders(
      filters,
      currentReportingCurrency,
      pagination
    );

    if (page.items.length === 0) {
      return page;
    }

    const productRefs = await this.lineItemRepository.findProductRefsByOrderIds(
      page.items.map((item) => item.internalOrderId)
    );

    return {
      ...page,
      items: page.items.map((item) => ({
        ...item,
        lineProducts: productRefs.get(item.internalOrderId) ?? [],
      })),
    };
  }

  /**
   * Data Coverage `'currency'` category aggregate-by-connection (#2713) —
   * thin pass-through to {@link
   * OrderRecordRepositoryPort.findCurrencyMismatchOrdersByConnection}. No
   * line-item enrichment here (unlike {@link getCurrencyMismatchOrders}) — a
   * count carries no `productId`/`variantId` to attach.
   */
  async getCurrencyMismatchOrdersByConnection(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<CoverageConnectionAggregateRow[]> {
    return this.repository.findCurrencyMismatchOrdersByConnection(
      filters,
      currentReportingCurrency
    );
  }

  /**
   * Data Coverage `'product-matching'` category drill-down (#2466) — thin
   * pass-through to {@link
   * OrderRecordRepositoryPort.findProductMatchingErrorOrders}.
   */
  async getProductMatchingErrorOrders(
    filters: OrderHealthSummaryFilters,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedProductMatchingErrorOrders> {
    return this.repository.findProductMatchingErrorOrders(filters, pagination);
  }

  /**
   * Record or clear the sales-document block (#2100), and the rule that decided
   * this order's document kind (#3186). Thin pass-through to the repository's
   * narrow absolute-set — see
   * {@link OrderRecordRepositoryPort.updateSalesDocumentBlock}. `null` clears
   * `block`, the ordinary path: the auto-issue gate is level-evaluated, so this
   * is called on every transition with the current answer.
   *
   * `matchedRule` carries no default (#3186 review) so that every caller states
   * whether it decided the rule at all — `{action: 'set'}` for the gate, which
   * re-decides both, and `{action: 'preserve'}` for a caller that decided only
   * the block.
   */
  async markSalesDocumentBlock(
    internalOrderId: string,
    block: SalesDocumentBlock | null,
    matchedRule: SalesDocumentMatchedRuleWrite
  ): Promise<void> {
    await this.repository.updateSalesDocumentBlock(internalOrderId, block, matchedRule);
  }

  /**
   * #2396 — the write half of "gate reports, caller persists" for fulfilment
   * routing. Thin by design: the decision belongs to the intercept, this only
   * records it.
   */
  async markFulfillmentBlock(
    internalOrderId: string,
    block: FulfillmentBlock | null
  ): Promise<void> {
    await this.repository.updateFulfillmentBlock(internalOrderId, block);
  }

  /** #3558 — thin read for the stock-change re-route. */
  async listOrderIdsHeldForVariant(
    reasons: readonly FulfillmentBlockReason[],
    variantId: string,
    limit: number
  ): Promise<string[]> {
    return this.repository.listOrderIdsHeldForVariant(reasons, variantId, limit);
  }

  /** #3485 — thin read for the reroute sweep. */
  async listOrderIdsByFulfillmentBlockReasons(
    reasons: readonly FulfillmentBlockReason[],
    page: { readonly afterOrderId: string | null; readonly limit: number }
  ): Promise<HeldOrderRef[]> {
    return this.repository.listOrderIdsByFulfillmentBlockReasons(reasons, page);
  }

  /**
   * #3455 — the write half of the intercept's routing-skip report. Thin by
   * design: the decision belongs to the intercept.
   */
  async markFulfillmentRoutingSkip(
    internalOrderId: string,
    reason: FulfillmentRoutingSkipReason | null
  ): Promise<void> {
    await this.repository.updateFulfillmentRoutingSkipReason(internalOrderId, reason);
  }

  /**
   * #2703 / #2704 - the write half of "gate reports, caller persists" for the
   * destination-routing narrowing. Thin by design, exactly like
   * {@link markFulfillmentBlock}: the decision belongs to `OrderSyncService`,
   * this only records it.
   */
  async markSentToChosenShop(internalOrderId: string, shopIds: readonly string[]): Promise<void> {
    await this.repository.markSentToChosenShop(internalOrderId, shopIds);
  }

  async wasSentToChosenShop(internalOrderId: string): Promise<boolean> {
    return this.repository.wasSentToChosenShop(internalOrderId);
  }

  async markDestinationRoutingBlock(
    internalOrderId: string,
    block: DestinationRoutingBlock | null
  ): Promise<void> {
    await this.repository.updateDestinationRoutingBlock(internalOrderId, block);
  }

  /**
   * Set or clear one producer's OMS inert state (#2352, first production writer
   * #2712). A pass-through to the repository's producer-scoped in-Postgres
   * read-modify-write: the `indeterminate` no-op, the producer-scoped
   * replacement and the `since` carry-forward all live in ONE statement there,
   * and re-deciding any of them here would be a second answer to the same
   * question.
   */
  async markOmsAttention<P extends AuthorityAttentionProducer>(
    internalOrderId: string,
    producer: P,
    outcome: AuthorityAttentionOutcome<P>
  ): Promise<void> {
    await this.repository.updateOmsAttention(internalOrderId, producer, outcome);
  }

  /**
   * Mark this order packed (#2287). The instant is stamped HERE rather than
   * taken from the caller: unlike `markCancelled`, which relays an instant an
   * external cancel event carries, "packed" is OpenLinker's own observation of
   * an operator action, so accepting a caller-supplied timestamp would let a
   * client backdate an audit fact.
   *
   * The repository write is guarded (`packedAt IS NULL`), so `false` means one
   * of exactly two things and they must be told apart: the order is already
   * packed (the idempotent replay — return the existing stamp untouched) or no
   * such order exists (throw). Only the re-read can distinguish them, and it is
   * also what makes the returned record authoritative on the winner's stamp
   * rather than on this call's discarded one.
   */
  async markPacked(internalOrderId: string, packedByUserId: string): Promise<OrderRecord> {
    const packedAt = new Date();
    // The guard's boolean IS the T5 edge (#2360). The repository's WHERE carries
    // `packedAt: IsNull()`, so `true` means THIS call performed the null -> value
    // transition — which is exactly spec §5.2's rule that re-writing `packedAt`
    // (a timestamp correction, a re-pack) must not re-fire. Capturing it costs
    // nothing and needs no new state; discarding it, as this method used to,
    // threw the transition signal away at the one layer that can emit.
    const isFirstPack = await this.repository.markPacked(internalOrderId, packedAt, packedByUserId);
    const record = await this.repository.findById(internalOrderId);
    if (!record) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
    if (isFirstPack) {
      await this.emitPackedTrigger(record, packedAt);
    }
    return record;
  }

  /**
   * Mark this order's buyer note read (#3538). The instant is stamped here, not
   * taken from the caller. The guarded write reports `false` for an already-read
   * order and for an absent row alike, so the re-read tells them apart: the
   * record is returned untouched for the first, `OrderRecordNotFoundException`
   * thrown for the second.
   */
  async setGiftOrder(internalOrderId: string, isGiftOrder: boolean): Promise<OrderRecord> {
    const found = await this.repository.setGiftOrder(internalOrderId, isGiftOrder);
    if (!found) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
    const record = await this.repository.findById(internalOrderId);
    if (!record) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
    return record;
  }

  async setUnreadBuyerMessages(internalOrderId: string, count: number): Promise<void> {
    await this.repository.setUnreadBuyerMessages(internalOrderId, Math.max(0, Math.trunc(count)));
  }

  async markBuyerNoteRead(internalOrderId: string, readByUserId: string): Promise<OrderRecord> {
    const current = await this.repository.findById(internalOrderId);
    if (!current) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
    // B-8: there is nothing to read; refuse rather than stamping a marker on an
    // order that carries no note.
    if (!current.hasBuyerNote) {
      throw new NoBuyerNoteException(internalOrderId);
    }
    await this.repository.markBuyerNoteRead(internalOrderId, new Date(), readByUserId);
    const record = await this.repository.findById(internalOrderId);
    if (!record) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
    return record;
  }

  /**
   * Fire T5 `order.packed`, best-effort (#2360).
   *
   * **Never able to fail the pack.** The operator physically packed a box; an
   * automation that cannot run is not a reason to refuse to record that, and a
   * throw here would roll the caller back into retrying a write that already
   * succeeded. The failure is logged and swallowed — the accepted cost is that a
   * crash between the committed write and this call loses the firing silently,
   * which is the safe direction (the alternative buys a second label).
   */
  async findDispatchDeadlineCandidates(
    connectionId: string,
    input: { windowEnd: Date; now: Date; limit: number; offset: number }
  ): Promise<OrderRecord[]> {
    return this.repository.findDispatchDeadlineCandidates(connectionId, input);
  }

  /**
   * Fire an order-subject edge trigger, best-effort (#3554: T9-T11, the T5
   * shape). The write that caused the fact has already committed, so a failed
   * emission is logged and swallowed rather than failing ingestion, a shipment
   * projection or a document issue - the safe direction, as for `order.packed`.
   */
  private async emitOrderTrigger(
    trigger:
      | 'order.received'
      | 'order.shipped'
      | 'order.document_issued'
      | 'order.paid'
      | 'order.cancelled'
      | 'order.delivered',
    record: OrderRecord,
    occurredAt: Date,
    now: Date = occurredAt
  ): Promise<void> {
    try {
      await this.automationEmission.emit({
        trigger,
        facts: buildOrderAutomationFacts(record, occurredAt),
        now,
      });
    } catch (error) {
      this.logger.warn(
        `Automation emission failed for ${trigger} on ${record.internalOrderId}: ` +
          `${(error as Error).message}`
      );
    }
  }

  private async emitPackedTrigger(record: OrderRecord, packedAt: Date): Promise<void> {
    try {
      await this.automationEmission.emit({
        trigger: 'order.packed',
        facts: buildOrderAutomationFacts(
          record,
          // The transition instant, not `record.placedAt`: the fact this trigger
          // is about is "an operator marked it packed", which happened now.
          packedAt
        ),
        now: packedAt,
      });
    } catch (error) {
      this.logger.warn(
        `Automation emission failed for order.packed on ${record.internalOrderId}: ` +
          `${(error as Error).message}`
      );
    }
  }

  /** Merge one operator edit into the overlay (#3542); the repository owns the atomicity. */
  async applyOrderEdit(input: ApplyOrderEditInput): Promise<OrderRecord | null> {
    return this.repository.applyOrderEdit(input);
  }

  countOpenOrdersByBundleVersion(
    bundleVariantId: string
  ): Promise<{ version: number; count: number }[]> {
    return this.repository.countOpenOrdersByBundleVersion(bundleVariantId);
  }

  async freezeLineExpansion(
    internalOrderId: string,
    expansion: LineExpansion
  ): Promise<LineExpansion> {
    return this.repository.freezeLineExpansion(internalOrderId, expansion);
  }

  /**
   * Clear this order's packed fact (#2287). Same missing-row disambiguation as
   * {@link markPacked}: the guarded write reports `false` both for an already-
   * unpacked order and for an absent one, so the re-read decides.
   */
  async clearPacked(internalOrderId: string): Promise<OrderRecord> {
    await this.repository.clearPacked(internalOrderId);
    const record = await this.repository.findById(internalOrderId);
    if (!record) {
      throw new OrderRecordNotFoundException(internalOrderId);
    }
    return record;
  }

  /**
   * Record a source-side amendment (#2283). A thin pass-through: the diff that
   * produced `changes` is pure and lives in the domain, the no-op suppression
   * lives in the repository's WHERE clause, and there is no re-read — unlike
   * {@link markPacked}, no caller needs the resulting record, and this runs on
   * the hot ingestion path where a second query would buy nothing.
   */
  async recordAmendment(
    internalOrderId: string,
    observedAt: Date,
    changes: OrderAmendmentChange[]
  ): Promise<void> {
    await this.repository.recordAmendment(internalOrderId, observedAt, changes);
  }
}
