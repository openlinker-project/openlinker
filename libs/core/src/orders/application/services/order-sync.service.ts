/**
 * Order Sync Service
 *
 * Application service for synchronizing orders from sources to destination processors.
 * Routes unified orders (with internal IDs) to every active connection whose adapter
 * supports the `OrderProcessorManager` capability — narrowed by an optional routing
 * filter, see below — with per-destination error isolation.
 *
 * ## Router-filtered fan-out (#2397, design §5.5)
 *
 * This service is RETAINED, not reinterpreted. Destination-mirror creation is a
 * commercial/catalogue act, distinct from fulfilment assignment — so under a
 * router the fan-out is merely NARROWED, by the optional
 * `OrderSyncRequest.destinationConnectionIds`. Absent ⇒ today's behaviour.
 *
 * **A filtered-out destination gets no `syncStatus[]` entry, by design, and
 * that is safe** because nothing downstream derives correctness from one:
 * for routed orders `fulfillmentState` is fed by work-progress-derived
 * shipments through `ShipmentDispatchService`, and the reservation
 * publish-subtraction never consults `fulfillmentState` at all (design §3
 * adjudication #1). The cost is presentational and is stated at the branch.
 *
 * This service resolves NO router and imports nothing from
 * `@openlinker/core/fulfillment` — the ids arrive as caller-supplied data, so
 * ADR-053's no-injection direction is preserved for free rather than merely
 * respected. Populating them at ingestion is #2400's.
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderSyncService}
 * @see {@link IOrderSyncService} for the service interface
 * @see {@link OrderProcessorManagerPort} for destination processor port
 * @see {@link IIntegrationsService} for adapter resolution
 */
import { Injectable, Inject } from '@nestjs/common';
import type {
  IOrderSyncService,
  OrderSyncRequest,
  OrderSyncResult,
} from '../interfaces/order-sync.service.interface';
import type { OrderProcessorManagerPort } from '../../domain/ports/order-processor-manager.port';
import { lowersStockOnOrderCreate } from '../../domain/ports/capabilities/order-create-stock-effect.capability';
import { isOrderContactRefresher } from '../../domain/ports/capabilities/order-contact-refresher.capability';
import { isOrderDeliveryUpdater } from '../../domain/ports/capabilities/order-delivery-updater.capability';
import {
  computeDeliveryFingerprint,
  type OrderDeliveryUpdateReport,
} from '../../domain/types/order-delivery-update.types';
import type { OrderSyncStatus } from '../../domain/types/order-sync.types';
import type { OrderCreate, OrderRef } from '../../domain/types/order-processor.types';
import { OrderStatusValues, type OrderItem } from '../../domain/types/order.types';
import { AdapterNotFoundException, IIntegrationsService } from '@openlinker/core/integrations';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { IMappingConfigService, MAPPING_CONFIG_SERVICE_TOKEN } from '@openlinker/core/mappings';
import {
  SyncLockPort,
  SYNC_LOCK_TOKEN,
  RETRY_CLASSIFIER_REGISTRY_TOKEN,
  type IRetryClassifierRegistry,
} from '@openlinker/core/sync';
import {
  IIdentifierMappingService,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  CORE_ENTITY_TYPE,
  DuplicateIdentifierMappingError,
  MappingAlreadyExistsError,
  isUnmatchedProductId,
} from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import { NoOrderDestinationsAvailableException } from '../../domain/exceptions/no-order-destinations-available.exception';
import {
  PRODUCT_COVERAGE_ENTITY_TYPES,
  VARIANT_COVERAGE_ENTITY_TYPES,
  isOrderOutsideDestinationCatalogue,
} from '../../domain/types/destination-catalogue-coverage.types';
import {
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  ISalesSpaceScopeService,
  type SalesSpaceScope,
} from '@openlinker/core/sales-spaces';
import type { DestinationRoutingBlock } from '../../domain/types/destination-routing-block.types';
import {
  chooseOrderShop,
  isOrderShop,
  type OrderShopChoice,
} from '../../domain/types/order-shop-choice.types';
import { deriveDestinationRoutingBlock } from '../../domain/types/destination-routing-block.types';
import { OrderCreateContendedException } from '../../domain/exceptions/order-create-contended.exception';
import { ORDER_CREATE_LOCK_TTL_MS, orderCreateLockKey } from './order-create-lock';
import { IOrderRecordService } from '../interfaces/order-record.service.interface';
import { IOrderHoldService } from '../interfaces/order-hold.service.interface';
import {
  INVENTORY_SALE_DECREMENT_SERVICE_TOKEN,
  MASTER_ABSORBED_RESERVATION_SERVICE_TOKEN,
  buildUnroutedSaleWorkId,
  classifySaleLine,
  POST_SALE_INVENTORY_REFRESH_SERVICE_TOKEN,
  type IInventorySaleDecrementService,
  type IMasterAbsorbedReservationService,
  type IPostSaleInventoryRefreshService,
  type SaleDecrementLineInput,
} from '@openlinker/core/inventory';
import { ORDER_HOLD_SERVICE_TOKEN, ORDER_RECORD_SERVICE_TOKEN } from '../../orders.tokens';

/** A shop the order goes to, with its adapter built. */
interface Destination {
  readonly connectionId: string;
  readonly adapter: OrderProcessorManagerPort;
}

/** The shops of an account, after its own choice of one (ADR-093). */
interface NarrowedShops<T> {
  readonly destinations: T[];
  /** Set when the choice left the order with nowhere to go. */
  readonly shopBlock?: DestinationRoutingBlock;
  /** Set when a choice decided: the order may only ever be in these. */
  readonly onlyShops?: readonly string[];
}

/** What one destination create did: a fresh order, or the one an earlier run made. */
interface DestinationCreateOutcome {
  readonly orderRef: OrderRef;
  /** `false` when the order already existed there and no create was issued. */
  readonly created: boolean;
}

/** A successful destination, and whether it declared that the create lowered its stock. */
interface SettledDestination extends DestinationCreateOutcome {
  readonly connectionId: string;
  readonly lowersStock: boolean;
  readonly delivery: DeliveryRelayOutcome;
}

/** What the delivery relay leaves for ingestion to store beside the sync status (#4195). */
interface DeliveryRelayOutcome {
  readonly fingerprint: string;
  readonly report?: OrderDeliveryUpdateReport;
}

@Injectable()
export class OrderSyncService implements IOrderSyncService {
  private readonly logger = new Logger(OrderSyncService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(MAPPING_CONFIG_SERVICE_TOKEN)
    private readonly mappingConfigService: IMappingConfigService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecordService: IOrderRecordService,
    @Inject(ORDER_HOLD_SERVICE_TOKEN)
    private readonly orderHoldService: IOrderHoldService,
    @Inject(POST_SALE_INVENTORY_REFRESH_SERVICE_TOKEN)
    private readonly postSaleInventoryRefresh: IPostSaleInventoryRefreshService,
    @Inject(MASTER_ABSORBED_RESERVATION_SERVICE_TOKEN)
    private readonly masterAbsorbedReservations: IMasterAbsorbedReservationService,
    @Inject(RETRY_CLASSIFIER_REGISTRY_TOKEN)
    private readonly retryClassifierRegistry: IRetryClassifierRegistry,
    @Inject(INVENTORY_SALE_DECREMENT_SERVICE_TOKEN)
    private readonly saleDecrements: IInventorySaleDecrementService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService
  ) {}

  async syncOrder(request: OrderSyncRequest): Promise<OrderSyncResult[]> {
    const { order, sourceConnectionId, sourceEventId } = request;
    // #3607: stock sites read the physical products; the mirror keeps `order.items`.
    // #4280: an unmatched line (catalogue-less mode) has no catalogue product, so
    // its synthetic id must not reach the stock sites below.
    const physicalProductIds =
      request.physicalProductIds ??
      order.items.map((item) => item.productId).filter((id) => !isUnmatchedProductId(id));

    this.logger.log(
      `Syncing order ${order.id} from source connection ${sourceConnectionId}${sourceEventId ? ` (event: ${sourceEventId})` : ''}`
    );

    // A storefront that sold a bundle lowered the bundle product, never the
    // components OpenLinker composed it from. First, and whatever the fan-out
    // does next: an order with no destination still sold the units.
    await this.lowerBundleComponents(request, sourceConnectionId, 'storefront');

    const requestedDestinations = request.destinationConnectionIds;
    const scope = await this.salesSpaceScope.forConnection(sourceConnectionId);
    const { destinations, unresolvedRequestedIds, shopBlock, onlyShops } = await this.resolveDestinations(
      order.id,
      scope,
      sourceConnectionId,
      requestedDestinations
    );

    // #2703 / #2704 — the ONE write point for the destination-routing block.
    //
    // It sits here, above every branch, so the cancelled / held / dispatched /
    // thrown paths each get exactly one write and cannot drift apart. The value
    // is level-triggered: a run that narrows nothing writes `null`, which is the
    // only thing that clears a stale reason once the routing configuration is
    // fixed. On the throwing branches below it has already been persisted, which
    // is the point — #2704 asks that an operator be able to see that a NAMED
    // destination was unreachable rather than that "nothing is configured".
    //
    // Note the one branch this cannot cover: when the fulfilment intercept HOLDS
    // an order, `syncOrder` is never called at all, so `OrderIngestionService`
    // clears the reason there. Without that, a stale routing reason would stand
    // beside a fresh `fulfillmentBlockReason` and assert "the router sent this
    // nowhere" about an order that is in fact held.
    // #3959 - an unfiltered fan-out that reached nothing is either "nothing to
    // mirror" (no other order destination exists at all) or "a destination is
    // switched off". Only that case pays for the extra read.
    const configuredDestinationCount =
      destinations.length === 0 && requestedDestinations === undefined && !shopBlock
        ? await this.countConfiguredDestinations(sourceConnectionId, scope)
        : undefined;

    await this.persistDestinationRoutingBlock(
      order.id,
      shopBlock ??
      deriveDestinationRoutingBlock({
        requestedDestinationIds: requestedDestinations,
        resolvedCount: destinations.length,
        unresolvedRequestedIds,
        configuredDestinationCount,
      })
    );

    if (onlyShops) {
      // Also settles what is left of the shops that no longer get the order: a
      // failed or waiting entry there could never be finished again.
      await this.orderRecordService.markSentToChosenShop(order.id, onlyShops);
    }

    // #2397 — an empty destination list conflates THREE conditions, and only one
    // of them is a non-event. `listCapabilityAdapters` is active-only, so they
    // must be told apart here:
    //
    //   (a1) no other destination exists at all       -> return [] (#3959)
    //   (a2) destinations exist, none is active       -> throw, retryable
    //   (b)  the router deliberately named NOBODY     -> warn, return []
    //   (c)  the router named ids none of which are
    //        currently eligible                       -> throw, naming them
    //
    // All four are persisted as an operator-visible reason by the write above:
    // `no-destination-configured`, `no-active-destination`,
    // `routed-to-no-destination` and `routed-destinations-unavailable`.
    if (destinations.length === 0) {
      // ADR-093 - the account's own choice of shop, already persisted above. An
      // order that waits is driven again by `orders.awaitingShop.resume` once it
      // can go, so the job does not spend its retries on a shop that is off.
      if (shopBlock) {
        if (shopBlock.reason !== 'no-active-destination') {
          this.logger.log(`Order ${order.id} goes to no shop: ${shopBlock.reason}`);
          return [];
        }
        throw new NoOrderDestinationsAvailableException(order.id, sourceConnectionId);
      }

      if (requestedDestinations !== undefined && requestedDestinations.length === 0) {
        // (b) Ruling 1 — a deliberate empty routing decision is a NON-EVENT and
        // must not throw. `MarketplaceOrderSyncHandler` wraps any throw in
        // `SyncJobExecutionError`, and `isNonRetryableError` consults the
        // PER-PLUGIN retry-classifier registry where a core `orders` exception
        // is registered nowhere — so it is retryable. That would re-run the
        // whole of `syncOrderFromSource` (a live marketplace `getOrder`,
        // `persistOrder`, identity resolution, projection updates) ~10 times
        // with backoff and end in a dead job whose `lastError` blames
        // connection configuration for what the ROUTER chose. Loud, and
        // pointing the wrong way.
        //
        // Returning [] makes ingestion's `results.map(...)` a no-op, matching
        // this file's own philosophy: `skipped_cancelled` and `skipped_held`
        // exist precisely so "nothing went wrong" cannot be routed into a retry.
        //
        // The #2397 known cost is CLOSED (#2703): no `syncStatus` row is
        // written — still correct, since there is no destination to key one on
        // — but the order now carries a persisted
        // `destinationRoutingBlockReason` of `'routed-to-no-destination'`, so
        // `/orders` renders a working router making a decision distinctly from
        // a configuration that was never set up. It is rendered NEUTRALLY and
        // never counted: on an install that legitimately routes some orders
        // nowhere this is a large, permanent and entirely healthy population.
        this.logger.warn(
          `Order ${order.id}: the routing decision named no destination for source connection ` +
            `${sourceConnectionId}; no destination provisioning and no sync-status rows written`
        );
        return [];
      }

      // (a1) #3959 - no connection other than the source can create orders, in
      // any status. A shop on its own has nothing to copy its orders to, and
      // that is a supported setup, not a failure: throwing here ended
      // ingestion before the sales-document step, so the order never got its
      // invoice or receipt, and the job retried ten times against a condition
      // no retry can change. Same non-event treatment as (b); the order carries
      // the neutral `no-destination-configured` reason written above.
      if (configuredDestinationCount === 0) {
        this.logger.log(
          `Order ${order.id}: no order destination other than source connection ` +
            `${sourceConnectionId} exists; nothing to mirror`
        );
        return [];
      }

      // (a2) a destination exists but none is active, and (c). The exception distinguishes them by whether it carries the
      // unresolved ids, and #2704 additionally persists (c) as
      // `'routed-destinations-unavailable'` before this throw.
      //
      // #2704 RESOLVED: a routing decision is a REQUIREMENT, not a preference.
      // It still throws rather than falling back to a sibling destination —
      // the router asked for a destination OpenLinker could not reach, the
      // retry that follows is appropriate since a disabled connection can be
      // re-enabled, and substituting a different destination would be a ROUTING
      // decision taken by the fan-out. This service resolves no router by
      // design (see the file header), so it is not the layer that may choose
      // one; a fallback ORDER is a router rule, and #2704 defers that to the
      // router's own semantics. A silent substitution is worse than the failure
      // it replaces. What changes here is only that the failure is now
      // operator-visible as a NAMED unreachable destination.
      //
      // The ids handed over are the SOURCE-ECHO-EXCLUDED set, never the raw
      // request: naming the source connection as "not an eligible destination"
      // would be a false statement about the operator's configuration. An
      // empty set with a non-empty request therefore means every named id WAS
      // the source — a distinct router misconfiguration the message names.
      throw new NoOrderDestinationsAvailableException(
        order.id,
        sourceConnectionId,
        unresolvedRequestedIds
      );
    }

    // #2284 — the `WHERE cancelledAt IS NULL` provisioning predicate. A source
    // cancellation is an observation, never gated (DESIGN-oms-authority-model
    // § 6.4), so a create/update job enqueued before the cancel — or an operator
    // retry afterwards — would otherwise still create the order in every
    // destination. Withhold instead: no lock, no `createOrder`, no mapping write.
    //
    // Deliberately RE-READ rather than threaded from ingestion: ingestion's own
    // snapshot is taken before item resolution and persist, so it is stale in
    // exactly the race this closes. A missing record means "nothing known", which
    // is not "cancelled" — proceed. A read failure PROPAGATES: provisioning a
    // possibly-cancelled order because a read blipped is the worse outcome.
    const record = await this.orderRecordService.getOrderRecord(order.id);
    if (record?.isCancelled) {
      const cancelledAt = record.cancelledAt as Date;
      this.logger.warn(
        `Order ${order.id} was cancelled at source (${cancelledAt.toISOString()}); skipping destination provisioning for ${destinations.length} destination(s)`
      );
      return destinations.map(({ connectionId }) => ({
        destinationConnectionId: connectionId,
        status: 'skipped_cancelled' as const,
        cancelledAt,
      }));
    }

    // #2339 — the hold gate, story L4: "a held order never reaches the
    // destination shop". It sits beside the cancellation predicate above and
    // reads the SAME way — a re-read at the choke point, not a value threaded
    // from a caller who may have looked before the hold was placed.
    //
    // Deliberately reads `order_holds` through `IOrderHoldService`, never
    // #2340's denormalised `order_records.activeHoldReason`: the projection is
    // a cache that loses on drift, and a gate that trusts a stale cache lets a
    // held order ship. That is the epic's L4 exit criterion.
    //
    // Unlike the cancellation skip, this one is NOT terminal: the next run
    // after a release provisions the order with no manual step, which is why no
    // per-destination sync status is persisted for it (see the ingestion
    // handler) and why it has its own result arm.
    //
    // A read failure PROPAGATES, for the same reason cancellation's does:
    // provisioning a possibly-held order because a read blipped is the worse
    // outcome.
    const openHold = await this.orderHoldService.getOpenHold(order.id);
    if (openHold) {
      this.logger.warn(
        `Order ${order.id} is on hold (${openHold.id}, reason '${openHold.reason}'); ` +
          `withholding destination provisioning for ${destinations.length} destination(s)`
      );
      return destinations.map(({ connectionId }) => ({
        destinationConnectionId: connectionId,
        status: 'skipped_held' as const,
        holdId: openHold.id,
        holdReason: openHold.reason,
      }));
    }

    // #4455 — the catalogue-coverage gate. A destination with no mapping for ANY
    // of the order's lines cannot create the order: every adapter resolves a
    // line through a mapping on its own connection and throws without one. So
    // it is not called, and the result is a neutral `skipped_unmapped` instead
    // of a `failed` row the operator could never fix. Mixed orders still
    // dispatch and fail explicitly (see `destination-catalogue-coverage.types`).
    const { dispatchable, outsideCatalogue } = await this.partitionByCatalogueCoverage(
      order.id,
      order.items,
      destinations,
      record?.syncStatus ?? []
    );
    const skippedUnmapped: OrderSyncResult[] = outsideCatalogue.map((connectionId) => ({
      destinationConnectionId: connectionId,
      status: 'skipped_unmapped' as const,
      unmappedLineCount: order.items.length,
    }));
    if (dispatchable.length === 0) {
      return skippedUnmapped;
    }

    // Resolve status mapping once — identical across all destinations
    const resolvedStatus = await this.mappingConfigService.resolveStatusMapping(
      sourceConnectionId,
      order.status
    );
    const orderStatus = resolvedStatus
      ? this.validateOrderStatus(resolvedStatus)
      : this.validateOrderStatus(order.status);

    // This projection is an ALLOWLIST and the one that actually feeds the
    // destination adapter: a field missing here is invisible to every
    // destination while being present on the order. Shared by the commercial
    // lines and the physical (bundle component) lines so the two cannot drift.
    const mapItem = (item: OrderItem): OrderItem => ({
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        price: item.price,
        sku: item.sku,
        ...(item.name !== undefined ? { name: item.name } : {}),
        ...(item.taxRate !== undefined ? { taxRate: item.taxRate } : {}),
        ...(item.taxRateCountry !== undefined ? { taxRateCountry: item.taxRateCountry } : {}),
        ...(item.unitPriceGross !== undefined ? { unitPriceGross: item.unitPriceGross } : {}),
        ...(item.gift !== undefined ? { gift: item.gift } : {}),
        ...(item.packQuantity !== undefined ? { packQuantity: item.packQuantity } : {}),
    });

    const orderCreate: OrderCreate = {
      orderNumber: order.orderNumber,
      // Always present, unlike `orderNumber` - see the field's own docblock for
      // why a destination needs an identifier it can count on.
      internalOrderId: order.id,
      status: orderStatus,
      customerId: order.customerId,
      // This projection is an ALLOWLIST, and it is the one that actually feeds
      // the destination adapter - the THIRD such list an `OrderItem` field has
      // to be named in, after the snapshot writer (`OrderRecordService`) and
      // the snapshot reader (`orderFromReadySnapshot`). A field missing here
      // is invisible to every destination while being perfectly present on the
      // order, which is the hardest of the three to diagnose: the data is
      // visibly there and the adapter still says it is not.
      items: order.items.map(mapItem),
      // #3607: the components a bundle expanded to, for a destination that
      // moves stock off its own document. Only present when something expanded.
      ...(request.physicalItems !== undefined && request.physicalItems.length > 0
        ? {
            physicalItems: request.physicalItems.map((item) => ({
              ...mapItem(item),
              ...(item.parentLineId !== undefined ? { parentLineId: item.parentLineId } : {}),
              ...(item.giftSlot === true ? { giftSlot: true } : {}),
              ...(item.shareGross !== undefined ? { shareGross: item.shareGross } : {}),
            })),
          }
        : {}),
      totals: {
        subtotal: order.totals.subtotal,
        tax: order.totals.tax,
        shipping: order.totals.shipping,
        total: order.totals.total,
        currency: order.totals.currency,
        taxTreatment: order.totals.taxTreatment,
        // Same rule as the per-line gross above, and needed for the same
        // reason: a shipping line composed from the net figure mislabels it.
        ...(order.totals.shippingGross !== undefined
          ? { shippingGross: order.totals.shippingGross }
          : {}),
        ...(order.totals.shippingTaxRate !== undefined
          ? { shippingTaxRate: order.totals.shippingTaxRate }
          : {}),
        // Carried so a destination that composes a document can say WHY its
        // lines and its total disagree, rather than only that they do.
        ...(order.totals.discountTotal !== undefined
          ? { discountTotal: order.totals.discountTotal }
          : {}),
      },
      shippingAddress: order.shippingAddress,
      billingAddress: order.billingAddress,
      shipping: order.shipping,
      pickupPoint: order.pickupPoint,
      source: { connectionId: sourceConnectionId, eventId: sourceEventId },
      // Threaded so a destination can record what the buyer has paid apart from
      // what the order is worth (#2600). Passed through, never derived.
      paymentStatus: order.paymentStatus,
      // How the buyer pays (#3294): passed through, never derived, and omitted
      // when the source reported none so the payload keeps its prior shape.
      ...(order.paymentMethod !== undefined ? { paymentMethod: order.paymentMethod } : {}),
      // Opaque source payment-method id (#3474): the lookup key for a
      // destination's operator-configured payment mapping. Present only when
      // the source reported one, so a payload without it stays byte-identical
      // to what destinations received before the field existed.
      ...(order.sourcePaymentMethod !== undefined
        ? { sourcePaymentMethod: order.sourcePaymentMethod }
        : {}),
      metadata: {
        // Required by destination adapters (e.g. WooCommerce) for idempotency checks.
        internalOrderId: order.id,
        // Neutral buyer email passthrough (#948 source → destination). Destination
        // adapters that provision a customer keyed on email (e.g. WooCommerce)
        // read this; platform-neutral and omitted when the source has no email.
        ...(order.customerEmail ? { buyerEmail: order.customerEmail } : {}),
        // Stamped once and shared across destinations: marks when OL started
        // dispatching this order, not per-destination completion time.
        syncedAt: new Date().toISOString(),
      },
    };

    // Dispatch in parallel with per-destination error isolation. Each create is
    // serialized per (order, destination) by a lock so converging triggers
    // (webhook + poll, or a job retry) on multiple workers can't double-create.
    const settled = await Promise.allSettled(
      dispatchable.map(({ connectionId, adapter }) =>
        this.createOrderIdempotently(adapter, connectionId, order.id, orderCreate).then(
          async ({ orderRef, created }): Promise<SettledDestination> => {
            // Outside the create lock (released by now) and only for an order
            // that already existed there: a fresh create carried this data.
            if (!created) {
              await this.refreshDestinationContact(
                adapter,
                connectionId,
                order.id,
                orderRef,
                orderCreate
              );
            }
            const delivery = created
              ? { fingerprint: computeDeliveryFingerprint(orderCreate) }
              : await this.relayDeliveryChange(
                  adapter,
                  connectionId,
                  order.id,
                  orderRef,
                  orderCreate,
                  record?.syncStatus.find((row) => row.destinationConnectionId === connectionId)
                );
            return {
              delivery,
              connectionId,
              orderRef,
              created,
              // Asked after the create so an adapter can answer from the shop's
              // own setting; never throws, so it cannot fail a create that landed.
              lowersStock: await lowersStockOnOrderCreate(adapter),
            };
          }
        )
      )
    );

    // Lock contention (a concurrent create is in-flight for the same order) is a
    // retryable condition, not a per-destination failure: rethrow so the sync
    // job retries (mirrors MissingOrderItemMappingError). By the retry the peer
    // worker has finished and the create is skipped.
    //
    // Note: the whole-job retry re-dispatches every destination, including ones
    // that already succeeded this run (they hit the core skip path) and a
    // sibling that genuinely failed (re-attempted as a side effect). Both are
    // safe because create is idempotent: the skip path returns the
    // destination-native external id from the persisted mapping (#909).
    const contended = settled.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === 'rejected' && outcome.reason instanceof OrderCreateContendedException
    );
    if (contended) {
      this.logger.warn(`Order ${order.id} create contended on a destination; retrying sync job`);
      throw contended.reason;
    }

    // Runs BEFORE the post-sale refresh is enqueued, so that refresh - whose
    // `setInventory` propagates the master's lowered number - can only ever
    // read an ATP where the absorbed hold is already gone.
    // Before the absorbed-hold consume: a component the shop did NOT lower must
    // move from its hold to the master in one step, not be released first.
    await this.lowerBundleComponentsAtDestinations(request, settled);
    await this.consumeHoldsAbsorbedByDestinations(order, settled, physicalProductIds);

    // Best-effort post-sale close of the "it sold, so re-read the master and
    // propagate" loop (#2623). The sweep (`master.inventory.syncAll`) is the
    // backstop — this just avoids waiting for it. Never allowed to fail the
    // sync itself: the destination create above is the correctness-critical
    // half, this is a latency optimization on top of it.
    //
    // Only fires when at least one destination actually created the order:
    // if every destination failed, nothing downstream decremented the
    // master's stock, so a refresh here would just spend outbound API quota
    // against the master for no observable change — worst timed during a
    // destination outage, when many orders fail at once.
    const anyDestinationSucceeded = settled.some((outcome) => outcome.status === 'fulfilled');
    if (anyDestinationSucceeded) {
      try {
        await this.postSaleInventoryRefresh.enqueue({
          productIds: physicalProductIds,
          // Byte-identical to the key this service used when the logic was
          // private here, so an order mid-flight across the deploy does not
          // re-enqueue under a new key.
          keyScope: `order:${order.id}`,
        });
      } catch (error) {
        this.logger.warn(
          `Failed to enqueue post-sale master inventory refresh for order ${order.id}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    // #3984: a destination that refused us for a reason its own plugin classifies
    // as deferrable (429 / 503) is not a failure the operator should have to
    // click through. Rethrow AFTER the successful siblings have finished their
    // post-create steps above: the runner then requeues the job penalty-free
    // with the plugin's delay (bounded by the deferral budget), and the rerun is
    // safe because create is idempotent per destination via its mapping, so
    // destinations that already succeeded hit the skip path. Permanent failures
    // and errors no classifier calls deferrable still settle as `failed` below.
    //
    // Opt-in per caller, and bounded: the runner's deferral budget is spent only
    // by the job that carries it, so a caller that does not pass
    // `request.deferralBudget` (or whose budget this deferral would overrun) gets
    // the pre-#3984 behaviour and the destination settles as `failed` with the
    // operator's Retry action. Rethrowing past the budget would let the job die
    // with no per-order `failed` row at all.
    const transient = settled.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === 'rejected' &&
        this.canDeferDestinationFailure(outcome.reason, request.deferralBudget)
    );
    if (transient) {
      // Persist the permanent failures of this run first: the rethrow skips the
      // caller's settle step, and a destination that failed for good would
      // otherwise show no failed row until the budget is spent.
      await this.settlePermanentFailuresBeforeDeferral(order.id, dispatchable, settled);
      this.logger.warn(
        `Order ${order.id} hit a transient destination failure; retrying sync job: ${
          transient.reason instanceof Error ? transient.reason.message : String(transient.reason)
        }`
      );
      throw transient.reason;
    }

    const dispatched = settled.map((outcome, index): OrderSyncResult => {
      const destinationConnectionId = dispatchable[index].connectionId;

      if (outcome.status === 'fulfilled') {
        const { orderRef, created, delivery } = outcome.value;
        this.logger.log(
          `Order ${order.id} synced to destination ${destinationConnectionId} (destination order: ${orderRef.orderId}${orderRef.orderNumber ? `, orderNumber: ${orderRef.orderNumber}` : ''})`
        );
        return {
          destinationConnectionId,
          status: 'success',
          orderRef,
          created,
          deliveryFingerprint: delivery.fingerprint,
          ...(delivery.report ? { deliveryUpdate: delivery.report } : {}),
        };
      }

      const message =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      this.logger.error(
        `Order ${order.id} failed to sync to destination ${destinationConnectionId}: ${message}`,
        outcome.reason instanceof Error ? outcome.reason.stack : undefined
      );
      return {
        destinationConnectionId,
        status: 'failed',
        error: { message },
      };
    });
    return [...dispatched, ...skippedUnmapped];
  }

  /**
   * #4455 — split the destinations into those that know at least one of the
   * order's lines (dispatched as before) and those that know none (skipped).
   *
   * Never skips a destination that already holds this order (a `synced` row or
   * an order mapping there): that copy exists and the update path must reach
   * it even if its catalogue mappings were removed since.
   *
   * The mapping reads are shared by every destination, because
   * `getExternalIds` answers for all connections at once. A read failure skips
   * nothing: the old behaviour (call the adapter, let it decide) is the safe
   * fallback, and an unreadable mapping must never turn into "not applicable".
   */
  private async partitionByCatalogueCoverage<D extends { connectionId: string }>(
    internalOrderId: string,
    lines: readonly OrderItem[],
    destinations: readonly D[],
    syncStatus: readonly OrderSyncStatus[]
  ): Promise<{ dispatchable: D[]; outsideCatalogue: string[] }> {
    let known: Map<string, Set<string>>;
    try {
      known = await this.readCatalogueCoverage(lines);
    } catch (error) {
      this.logger.warn(
        `Order ${internalOrderId}: catalogue coverage could not be read, dispatching to every destination: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return { dispatchable: [...destinations], outsideCatalogue: [] };
    }

    const dispatchable: D[] = [];
    const outsideCatalogue: string[] = [];
    for (const destination of destinations) {
      const outside =
        isOrderOutsideDestinationCatalogue(lines, known, destination.connectionId) &&
        !(await this.destinationAlreadyHoldsOrder(
          internalOrderId,
          destination.connectionId,
          syncStatus
        ));
      if (outside) {
        this.logger.log(
          `Order ${internalOrderId}: destination ${destination.connectionId} has no mapping for any ` +
            `of the ${lines.length} line(s); not mirroring it there`
        );
        outsideCatalogue.push(destination.connectionId);
      } else {
        dispatchable.push(destination);
      }
    }
    return { dispatchable, outsideCatalogue };
  }

  private async destinationAlreadyHoldsOrder(
    internalOrderId: string,
    destinationConnectionId: string,
    syncStatus: readonly OrderSyncStatus[]
  ): Promise<boolean> {
    if (
      syncStatus.some(
        (row) => row.destinationConnectionId === destinationConnectionId && row.status === 'synced'
      )
    ) {
      return true;
    }
    return (await this.findDestinationMapping(internalOrderId, destinationConnectionId)) !== null;
  }

  /** Connection ids holding a coverage mapping, keyed by the line's product / variant id. */
  private async readCatalogueCoverage(
    lines: readonly OrderItem[]
  ): Promise<Map<string, Set<string>>> {
    const lookups = new Map<string, readonly string[]>();
    for (const line of lines) {
      // A catalogue-less (#4280) line has no catalogue product, so no mapping
      // can exist for it anywhere; reading would only spend queries.
      if (!isUnmatchedProductId(line.productId)) {
        lookups.set(line.productId, PRODUCT_COVERAGE_ENTITY_TYPES);
      }
      if (line.variantId) {
        lookups.set(line.variantId, VARIANT_COVERAGE_ENTITY_TYPES);
      }
    }
    const known = new Map<string, Set<string>>();
    await Promise.all(
      [...lookups].map(async ([internalId, entityTypes]) => {
        const connections = new Set<string>();
        for (const entityType of entityTypes) {
          const mappings = await this.identifierMapping.getExternalIds(entityType, internalId);
          for (const mapping of mappings) connections.add(mapping.connectionId);
        }
        known.set(internalId, connections);
      })
    );
    return known;
  }

  /**
   * True when a destination plugin's own classifier says this failure is a
   * deferrable one AND the caller's deferral budget can still grant the wait.
   * A deterministic cause wins the tie, mirroring the runner, so a failure one
   * plugin calls permanent is never re-driven for ever.
   */
  private canDeferDestinationFailure(
    cause: unknown,
    budget: OrderSyncRequest['deferralBudget']
  ): boolean {
    if (!budget) {
      return false;
    }
    if (this.retryClassifierRegistry.isNonRetryable(cause)) {
      return false;
    }
    const deferral = this.retryClassifierRegistry.resolveRetryDeferral(cause);
    if (deferral === null) {
      return false;
    }
    // Same arithmetic as the runner (`<=`), so "we rethrow" and "the runner
    // grants it" cannot disagree.
    return budget.spentMs + deferral.delaySeconds * 1000 <= budget.maxMs;
  }

  /**
   * Best-effort `failed` rows for destinations that were rejected and are not
   * themselves deferrable, written before a sibling's deferral rethrows.
   */
  private async settlePermanentFailuresBeforeDeferral(
    orderId: string,
    destinations: ReadonlyArray<{ connectionId: string }>,
    settled: ReadonlyArray<PromiseSettledResult<unknown>>
  ): Promise<void> {
    await Promise.all(
      settled.map(async (outcome, index) => {
        if (
          outcome.status !== 'rejected' ||
          outcome.reason instanceof OrderCreateContendedException ||
          this.isDeferrableByPlugin(outcome.reason)
        ) {
          return;
        }
        const destinationConnectionId = destinations[index].connectionId;
        try {
          await this.orderRecordService.updateSyncStatus(orderId, destinationConnectionId, {
            destinationConnectionId,
            status: 'failed',
            error:
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          });
        } catch (error) {
          this.logger.warn(
            `Could not record failed sync status for order ${orderId} on destination ${destinationConnectionId}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      })
    );
  }

  private isDeferrableByPlugin(cause: unknown): boolean {
    return (
      !this.retryClassifierRegistry.isNonRetryable(cause) &&
      this.retryClassifierRegistry.resolveRetryDeferral(cause) !== null
    );
  }

  /**
   * Consume the advisory holds each successful destination has absorbed.
   *
   * A destination that is also the product master owning a reserved position
   * lowers its own stock when the order is created there, so a `published` hold
   * for the same units would otherwise subtract them twice from what
   * marketplaces are told, until the dispatch consume. Which holds qualify is
   * the inventory context's decision (`IMasterAbsorbedReservationService`);
   * this only says which connections received the order.
   *
   * Runs for a skipped create as well as a fresh one, because a re-ingestion is
   * how a hold left open by an earlier run (or by a release that predates this
   * step) gets closed. A fresh create does not republish here: the post-sale
   * re-read enqueued right after does it with the master's new number. A
   * skipped create does, since its re-read already ran and its key is spent.
   *
   * Only a destination that DECLARES the create lowers its stock
   * (`OrderCreateStockEffect`) is asked. The assumption is per shop, not
   * global: a shop configured not to subtract stock on purchase never removed
   * the units, so consuming its holds would over-promise until the next master
   * sync. An undeclared destination keeps its holds until dispatch.
   *
   * Best-effort: the destination create is the correctness-critical half and is
   * already done. A failure leaves the hold standing - an under-sell until
   * dispatch, never an oversell - and the next re-ingestion retries it.
   */
  private async consumeHoldsAbsorbedByDestinations(
    order: OrderSyncRequest['order'],
    settled: ReadonlyArray<PromiseSettledResult<SettledDestination>>,
    productIds: readonly string[]
  ): Promise<void> {
    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled') continue;
      const { connectionId, created, lowersStock } = outcome.value;
      if (!lowersStock) {
        this.logger.debug(
          `Destination ${connectionId} does not declare that an order create lowers its stock; ` +
            `order ${order.id} keeps its holds until dispatch`
        );
        continue;
      }
      try {
        await this.masterAbsorbedReservations.consumeAbsorbedHolds({
          orderRecordId: order.id,
          masterConnectionId: connectionId,
          productIds,
          propagate: !created,
        });
      } catch (error) {
        this.logger.warn(
          `Could not consume holds absorbed by destination ${connectionId} for order ` +
            `${order.id}; they stay until dispatch or the next re-ingestion: ` +
            `${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  /**
   * Lower, in a destination that is also their product master, the components
   * of a bundle whose composition only OpenLinker knows (OMS off; a routed
   * order never reaches this service, its work does the same through #3453).
   *
   * The destination received the order with the BUNDLE line, so it lowered the
   * bundle product and left the components untouched; their holds would then be
   * consumed as "absorbed" and the components over-promised for good. The same
   * sale decrement a routed order uses (#3453) lowers them instead: per-line
   * claim before the write, never sent twice, hold consumed after, mirror and
   * propagation. Keyed `mirror:{destination}`, so a re-ingestion replays and a
   * failed line heals on the next one. A bundle the destination composes
   * natively is skipped by the decrement itself (it took the components out).
   *
   * Best-effort, like the absorbed-hold consume beside it: the create is done.
   */
  private async lowerBundleComponentsAtDestinations(
    request: OrderSyncRequest,
    settled: ReadonlyArray<PromiseSettledResult<SettledDestination>>
  ): Promise<void> {
    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled' || !outcome.value.lowersStock) continue;
      await this.lowerBundleComponents(request, outcome.value.connectionId, 'mirror');
    }
  }

  /**
   * One sale decrement for the bundle components `connectionId` owns, keyed
   * `{kind}:{connectionId}` so a re-ingestion replays it instead of lowering
   * twice. Lowers nothing for a cancelled order. Never throws: the order is
   * already taken.
   */
  private async lowerBundleComponents(
    request: OrderSyncRequest,
    connectionId: string,
    kind: 'storefront' | 'mirror'
  ): Promise<void> {
    const lines = bundleComponentLines(request);
    if (lines.length === 0) return;
    try {
      // A cancelled order sold nothing. Re-read rather than trust the snapshot:
      // an order first seen already cancelled, or a line healed by a re-ingestion
      // after the cancellation's reversal ran, would otherwise be lowered with no
      // reversal to follow. Same rule as the routed sale decrement handler.
      if (request.order.status === 'cancelled') return;
      const record = await this.orderRecordService.getOrderRecord(request.order.id);
      if (record?.isCancelled) return;
      const result = await this.saleDecrements.decrementForWork({
        orderId: request.order.id,
        workId: buildUnroutedSaleWorkId(kind, connectionId),
        orderSourceConnectionId: request.sourceConnectionId,
        bundleLineOwners: [connectionId],
        onlyOwnerConnectionId: connectionId,
        locationId: null,
        lines,
      });
      if (result.lines.length === 0) return;
      if (result.retryableLineIds.length > 0 || result.holdCloseFailedLineIds.length > 0) {
        this.logger.warn(
          `Bundle components of order ${request.order.id} not fully lowered in ${connectionId}: ` +
            `retryable=[${result.retryableLineIds.join(',')}] ` +
            `holdCloseFailed=[${result.holdCloseFailedLineIds.join(',')}]; the next re-ingestion retries`
        );
      }
      await this.orderRecordService.markOmsAttention(
        request.order.id,
        'sale-decrement',
        result.attention.kind === 'none'
          ? { kind: 'none' }
          : { kind: 'blocked', reason: 'stock-decrement-blocked', detail: result.attention.detail }
      );
    } catch (error) {
      this.logger.warn(
        `Could not lower bundle components of order ${request.order.id} in ${connectionId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Let a destination that already holds this order reconcile contact fields
   * the source revealed only after the first create (`OrderContactRefresher`).
   *
   * Without it a re-ingested order never reaches the destination again: the
   * recorded mapping makes every later run skip the create, so a stand-in the
   * destination needed at create time (a contact field the source had not
   * provided yet) would stay forever. What to change, and what to leave alone
   * because an operator already fixed it, is the adapter's decision.
   *
   * Best-effort and never throws: the order is already at the destination, so a
   * failure here is warn-logged and the sync result stays a success. The next
   * re-ingestion asks again.
   */
  private async refreshDestinationContact(
    adapter: OrderProcessorManagerPort,
    destinationConnectionId: string,
    internalOrderId: string,
    orderRef: OrderRef,
    orderCreate: OrderCreate
  ): Promise<void> {
    if (!isOrderContactRefresher(adapter)) return;
    try {
      await adapter.refreshOrderContact({ externalOrderId: orderRef.orderId, order: orderCreate });
    } catch (error) {
      this.logger.warn(
        `Could not refresh contact details of order ${internalOrderId} at destination ` +
          `${destinationConnectionId} (destination order: ${orderRef.orderId}): ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Carry a changed delivery point or shipping method to a destination that
   * already holds the order (`OrderDeliveryUpdater`, #4195).
   *
   * Idempotent on the VALUE: the digest of what the copy was last given is kept
   * on its sync status and compared with the order's current one, so the same
   * change re-ingested by a poll and a webhook is relayed once. Where no digest
   * was ever stored (a copy created before the relay existed) the current value
   * is recorded as the baseline and nothing is relayed: what the copy holds is
   * unknown, and editing every historical order on first sight would touch
   * orders nobody changed.
   *
   * Never throws: the order is already at the destination. A refusal (the copy
   * is fulfilled, closed or cancelled) and a destination without the
   * capability are recorded with their reason and their digest, since asking
   * again cannot change the answer. A failed call keeps the OLD digest so the
   * next re-ingestion tries again.
   */
  private async relayDeliveryChange(
    adapter: OrderProcessorManagerPort,
    destinationConnectionId: string,
    internalOrderId: string,
    orderRef: OrderRef,
    orderCreate: OrderCreate,
    previous: OrderSyncStatus | undefined
  ): Promise<DeliveryRelayOutcome> {
    const current = computeDeliveryFingerprint(orderCreate);
    const stored = previous?.deliveryFingerprint;
    if (stored === undefined) {
      return { fingerprint: current, report: previous?.deliveryUpdate };
    }
    if (stored === current) {
      return { fingerprint: current, report: previous?.deliveryUpdate };
    }

    const at = new Date();
    if (!isOrderDeliveryUpdater(adapter)) {
      this.logger.warn(
        `Delivery point of order ${internalOrderId} changed at the source, but destination ` +
          `${destinationConnectionId} cannot edit an order after create; its copy keeps the old one`
      );
      return {
        fingerprint: current,
        report: {
          outcome: 'unsupported',
          detail: 'The destination cannot edit an order after it is created',
          at,
        },
      };
    }

    try {
      const result = await adapter.updateOrderDelivery({
        externalOrderId: orderRef.orderId,
        order: orderCreate,
      });
      if (result.outcome === 'refused') {
        this.logger.warn(
          `Destination ${destinationConnectionId} refused the new delivery point of order ` +
            `${internalOrderId} (destination order ${orderRef.orderId}): ${result.reason}` +
            `${result.detail ? ` - ${result.detail}` : ''}`
        );
        return {
          fingerprint: current,
          report: {
            outcome: 'refused',
            reason: result.reason,
            ...(result.detail ? { detail: result.detail } : {}),
            at,
          },
        };
      }
      this.logger.log(
        `Delivery point of order ${internalOrderId} ${result.outcome} at destination ` +
          `${destinationConnectionId} (destination order ${orderRef.orderId})`
      );
      return {
        fingerprint: current,
        report: {
          outcome: result.outcome,
          ...(result.outcome === 'updated' && result.detail ? { detail: result.detail } : {}),
          at,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Could not update the delivery point of order ${internalOrderId} at destination ` +
          `${destinationConnectionId} (destination order ${orderRef.orderId}): ${message}`
      );
      return { fingerprint: stored, report: { outcome: 'failed', detail: message, at } };
    }
  }

  /**
   * Create one order at one destination, idempotently, under a per-(order,
   * destination) lock — platform-agnostically, with no per-adapter create-or-skip
   * code (#909).
   *
   * The lock removes the multi-worker race the adapter could not (`sync-job.runner`
   * locks per-job, not per-order). Two skip paths read the destination mapping:
   * - **Lock held by a peer (contention):** re-read the mapping; if the peer
   *   already created the order, synthesize the ref from it; otherwise throw a
   *   retryable `OrderCreateContendedException` so the sync job retries.
   * - **Lock acquired:** re-read the mapping first (a *prior, completed* run may
   *   already have created+mapped this order before the lock was released); skip
   *   if present, else create via the adapter and persist the external↔internal
   *   mapping. The adapter returns the destination-native external id, which is
   *   what every consumer of `OrderRef.orderId` / `syncStatus.externalOrderId`
   *   expects.
   */
  private async createOrderIdempotently(
    adapter: OrderProcessorManagerPort,
    destinationConnectionId: string,
    internalOrderId: string,
    orderCreate: OrderCreate
  ): Promise<DestinationCreateOutcome> {
    const lockKey = orderCreateLockKey(destinationConnectionId, internalOrderId);
    const token = await this.syncLock.acquire(lockKey, ORDER_CREATE_LOCK_TTL_MS);

    if (!token) {
      const existing = await this.findDestinationMapping(internalOrderId, destinationConnectionId);
      if (existing) {
        this.logger.log(
          `Order ${internalOrderId} already present at destination ${destinationConnectionId} ` +
            `(concurrent create resolved); skipping create`
        );
        return { orderRef: { orderId: existing }, created: false };
      }
      throw new OrderCreateContendedException(internalOrderId, destinationConnectionId);
    }

    try {
      // A prior completed run may already have created + mapped this order
      // (lock since released). Skip rather than POST a duplicate.
      const existing = await this.findDestinationMapping(internalOrderId, destinationConnectionId);
      if (existing) {
        this.logger.log(
          `Order ${internalOrderId} already present at destination ${destinationConnectionId}; ` +
            `skipping create`
        );
        return { orderRef: { orderId: existing }, created: false };
      }

      // Create-then-record is non-atomic: if createOrder succeeds but
      // persistDestinationMapping throws a non-duplicate (transient) error, the
      // destination order exists with no mapping. On the next retry this method
      // re-enters createOrder (the mapping read finds nothing); the adapter's
      // own platform-side duplicate recovery is what prevents a second
      // destination order in that window — hence the port contract asks adapters
      // to keep it as defense-in-depth.
      const orderRef = await adapter.createOrder(orderCreate);
      await this.persistDestinationMapping(
        internalOrderId,
        destinationConnectionId,
        orderRef,
        orderCreate.orderNumber
      );
      return { orderRef, created: true };
    } finally {
      // Best-effort release — never let a release failure mask the create result.
      try {
        await this.syncLock.release(lockKey, token);
      } catch (releaseError) {
        this.logger.warn(
          `Failed to release order-create lock ${lockKey}: ` +
            `${releaseError instanceof Error ? releaseError.message : String(releaseError)}`
        );
      }
    }
  }

  /**
   * Return the destination-native external order id mapped to this internal
   * order at the given destination connection, or null if no mapping exists.
   */
  private async findDestinationMapping(
    internalOrderId: string,
    destinationConnectionId: string
  ): Promise<string | null> {
    const mappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Order,
      internalOrderId
    );
    return mappings.find((m) => m.connectionId === destinationConnectionId)?.externalId ?? null;
  }

  /**
   * Persist the external↔internal order mapping after a successful create. A
   * concurrent worker may have inserted the same mapping between our skip-read
   * and this write (the lock bounds same-process contention, not cross-process
   * unique-constraint races), so a duplicate is the expected idempotent outcome
   * and is swallowed.
   */
  private async persistDestinationMapping(
    internalOrderId: string,
    destinationConnectionId: string,
    orderRef: OrderRef,
    orderNumber?: string
  ): Promise<void> {
    try {
      await this.identifierMapping.createMapping(
        CORE_ENTITY_TYPE.Order,
        orderRef.orderId,
        destinationConnectionId,
        internalOrderId,
        {
          metadata: {
            orderNumber: orderRef.orderNumber ?? orderNumber,
            createdAt: new Date().toISOString(),
          },
        }
      );
    } catch (error) {
      if (
        error instanceof DuplicateIdentifierMappingError ||
        error instanceof MappingAlreadyExistsError
      ) {
        this.logger.debug(
          `Destination order mapping already present for internalOrderId=${internalOrderId} ` +
            `externalOrderId=${orderRef.orderId} (idempotent create resolved)`
        );
        return;
      }
      throw error;
    }
  }

  /**
   * Persist the destination-routing block, best-effort (#2703 / #2704).
   *
   * NEVER allowed to fail the sync, and never allowed to mask a real error: on
   * the throwing branches this runs BEFORE the throw, so an exception raised
   * here would replace `NoOrderDestinationsAvailableException` with a
   * persistence fault and tell the operator the wrong thing entirely. The block
   * is an operator-facing explanation, not a correctness input — mirroring
   * `OrderIngestionService.persistFulfillmentOutcome`.
   */
  private async persistDestinationRoutingBlock(
    internalOrderId: string,
    block: DestinationRoutingBlock | null
  ): Promise<void> {
    try {
      await this.orderRecordService.markDestinationRoutingBlock(internalOrderId, block);
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      // ERROR, not warn, for two reasons. Losing this write means the operator
      // loses the reason entirely and `/orders` falls back to the ambiguous "No
      // destinations" — which is precisely the silence #2703 exists to remove,
      // so it is not a warning about routing but a failure of OL's own
      // bookkeeping. It also keeps the `warn` channel meaning exactly one thing
      // on this path (the router narrowed the fan-out), which is what lets the
      // #2397 tests assert a warn COUNT without a bookkeeping failure inflating
      // it — a collision that surfaced as three failing tests rather than as a
      // wrong log level, and would otherwise have been read as noise.
      this.logger.error(
        `Failed to persist the destination-routing block (swallowed): ` +
          `error=${errorName} orderId=${internalOrderId} reason=${block?.reason ?? 'none'}`
      );
    }
  }

  /**
   * Resolve the destinations to dispatch to, applying the optional router
   * filter (#2397).
   *
   * `unresolvedRequestedIds` reads as THREE states (#2703 / #2704 widened this
   * from #2397's two):
   *
   *   - `undefined` — NO routing filter was supplied. The meaningful
   *     distinction, and the state every install is in today.
   *   - `[]` — a filter was supplied and every named id resolved (or every one
   *     of them named the source itself, which the caller tells apart by the
   *     request being non-empty).
   *   - non-empty — some or all named ids resolved to no eligible destination,
   *     source echoes already removed and deduped.
   *
   * #2397 returned the ids ONLY when nothing resolved, so that the field never
   * had to be read together with `destinations`. That property is deliberately
   * given up here: the PARTIAL case is exactly the combination
   * `destinations.length > 0 && unresolved.length > 0`, and before #2704 it was
   * reported by a `logger.warn` and nothing else — the order mirrored to fewer
   * destinations than routing asked for with nothing outside the log to say so.
   * The exception path is unaffected, since it only ever reads this field when
   * `destinations` is empty.
   *
   * Source-echo ids are excluded from the unresolved set, and that exclusion is
   * load-bearing rather than cosmetic — see the body.
   */
  /**
   * How many connections other than the source can create orders, in ANY
   * status except archived (#3959). Lazy, so no adapter is built and no
   * credentials are resolved just to count.
   */
  private async countConfiguredDestinations(
    sourceConnectionId: string,
    scope: SalesSpaceScope
  ): Promise<number> {
    const configured = await this.listConfiguredDestinations();
    return configured.filter(
      ({ connectionId, connection }) =>
        connectionId !== sourceConnectionId && scope.allows(connection)
    ).length;
  }

  private listConfiguredDestinations(): ReturnType<IIntegrationsService['listCapabilityAdapters']> {
    return this.integrationsService.listCapabilityAdapters({
      capability: 'OrderProcessorManager',
      includeAllStatuses: true,
      lazy: true,
    });
  }

  /**
   * One order, one shop (ADR-093): narrow the shops of the sales space to the one the
   * account names.
   *
   * An order that is already in a shop stays there, whatever the account names
   * now: creating it in another shop as well would be a second real order for
   * one sale. Without a choice every shop gets the order, so there "already in
   * a shop" ends it only when a choice put it there.
   */
  private async narrowToChosenShop<T extends { connectionId: string }>(
    orderId: string,
    scope: SalesSpaceScope,
    sourceConnectionId: string,
    shops: T[]
  ): Promise<NarrowedShops<T>> {
    if (scope.unassigned) {
      return { destinations: [], shopBlock: { reason: 'source-without-sales-space', detail: null } };
    }
    const choice = await this.readShopChoice(scope);
    const named = choice.kind === 'named' ? choice.connectionId : null;
    const chosen = shops.filter(({ connectionId }) => connectionId === named);
    const switchedOff =
      named !== null && chosen.length === 0
        ? (await this.listConfiguredDestinations()).find(({ connectionId }) => connectionId === named)
        : undefined;
    // A source of products that takes no orders (Amazon) says nothing about them.
    const everyShop =
      choice.kind === 'every-shop' || (named !== null && chosen.length === 0 && !switchedOff);

    const kept = await this.keepInItsShop(orderId, sourceConnectionId, shops, everyShop);
    if (kept) return kept;
    if (everyShop) return { destinations: shops };
    if (chosen.length > 0) return { destinations: chosen, onlyShops: [chosen[0].connectionId] };
    if (choice.kind === 'nowhere') {
      // A shop on its own keeps the older, more helpful answer (#3959).
      return choice.reason === 'kept-in-source-shop' &&
        (await this.countConfiguredDestinations(sourceConnectionId, scope)) === 0
        ? { destinations: [] }
        : { destinations: [], onlyShops: [], shopBlock: { reason: choice.reason, detail: null } };
    }
    const allowed = switchedOff !== undefined && scope.allows(switchedOff.connection);
    return {
      destinations: [],
      onlyShops: named === null ? [] : [named],
      shopBlock: {
        reason: allowed ? 'chosen-shop-unavailable' : 'chosen-shop-other-sales-space',
        detail: null,
      },
    };
  }

  /** Where an order that is already in a shop goes, or `null` when it may go to a new one. */
  private async keepInItsShop<T extends { connectionId: string }>(
    orderId: string,
    sourceConnectionId: string,
    shops: T[],
    everyShop: boolean
  ): Promise<NarrowedShops<T> | null> {
    const holderIds = (await this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Order, orderId))
      .map(({ connectionId }) => connectionId)
      .filter((connectionId) => connectionId !== sourceConnectionId);
    if (holderIds.length === 0) return null;

    const alreadyIn = shops.filter(({ connectionId }) => holderIds.includes(connectionId));
    const chosenOnce = !everyShop || (await this.orderRecordService.wasSentToChosenShop(orderId));
    if (alreadyIn.length > 0) {
      return chosenOnce ? { destinations: alreadyIn, onlyShops: holderIds } : null;
    }

    // An archived shop is gone, so only one that can come back holds the order.
    const scopes = await this.salesSpaceScope.forConnections([sourceConnectionId, ...holderIds]);
    const holders = holderIds.flatMap((id) => {
      const connection = scopes.get(id)?.source;
      return connection && connection.status !== 'archived' ? [connection] : [];
    });
    if (holders.length === 0) return null;
    const own = holders.filter((holder) => scopes.get(sourceConnectionId)?.allows(holder));
    if (own.length > 0 && !chosenOnce) return null;
    if (own.some((h) => h.status !== 'active' && h.enabledCapabilities.includes('OrderProcessorManager'))) {
      return {
        destinations: [],
        onlyShops: holderIds,
        shopBlock: { reason: 'no-active-destination', detail: null },
      };
    }
    return {
      destinations: [],
      onlyShops: holderIds,
      shopBlock: {
        reason: own.length > 0 ? 'no-destination-configured' : 'kept-in-source-shop',
        detail: null,
      },
    };
  }

  async wouldOrdersWait(sourceConnectionId: string): Promise<boolean> {
    const scope = await this.salesSpaceScope.forConnection(sourceConnectionId);
    if (scope.unassigned) return true;
    const choice = await this.readShopChoice(scope);
    if (choice.kind !== 'named') return false;
    const shop = (await this.listConfiguredDestinations()).find(
      ({ connectionId }) => connectionId === choice.connectionId
    );
    return shop !== undefined && (shop.connection.status !== 'active' || !scope.allows(shop.connection));
  }

  private async readShopChoice({ source }: SalesSpaceScope): Promise<OrderShopChoice> {
    if (!source) return { kind: 'every-shop' };
    let isShop = false;
    if (source.enabledCapabilities.includes('ProductMaster')) {
      const { supportedCapabilities } = await this.integrationsService.resolveAdapterMetadata({
        platformType: source.platformType,
        ...(source.adapterKey ? { adapterKey: source.adapterKey } : {}),
      });
      isShop = isOrderShop(source.enabledCapabilities, supportedCapabilities);
    }
    return chooseOrderShop({ connectionId: source.id, config: source.config, isShop });
  }

  private async resolveDestinations(
    orderId: string,
    scope: SalesSpaceScope,
    sourceConnectionId: string,
    destinationConnectionIds?: readonly string[]
  ): Promise<{
    destinations: Destination[];
    unresolvedRequestedIds?: readonly string[];
    shopBlock?: DestinationRoutingBlock;
    onlyShops?: readonly string[];
  }> {
    // Lazy, so the broken credentials of a shop this order never goes to cannot
    // stop it. The router filter is applied to the RESULT below, never pushed down
    // into this call: narrowing here would put the filter beneath the
    // capability gate, where the three conditions behind an empty list stop
    // being distinguishable from one another.
    const resolved =
      await this.integrationsService.listCapabilityAdapters<OrderProcessorManagerPort>({
        capability: 'OrderProcessorManager',
        lazy: true,
      });

    const eligible = resolved.filter(
      ({ connectionId, connection }) =>
        connectionId !== sourceConnectionId && scope.allows(connection)
    );
    // Reading `adapter` is what builds it (a lazy entry holds a Promise). A shop
    // whose adapter this build does not have is skipped, as the eager listing does.
    const build = async (entries: typeof eligible): Promise<Destination[]> => {
      const built = await Promise.all(
        entries.map(async (entry): Promise<Destination[]> => {
          const { connectionId } = entry;
          try {
            return [{ connectionId, adapter: await Promise.resolve(entry.adapter) }];
          } catch (error) {
            if (!(error instanceof AdapterNotFoundException)) throw error;
            this.logger.warn(`Skipping connection ${connectionId}: ${error.message}`);
            return [];
          }
        })
      );
      return built.flat();
    };

    // #2397 ruling 4 — DEGRADE TO UNFILTERED, NEVER TO FILTERED-EMPTY.
    //
    // A caller with no routing answer must omit this field, never pass `[]`.
    // `undefined` degrades to the unfiltered fan-out every install has today;
    // `[]` is a router that positively selected nobody. Get that backwards and
    // provisioning silently stops on every install that exists.
    //
    // Note the deliberate asymmetry with #2393's `assertRoutingPlanResolved`,
    // which RAISES on an *unrecognised* plan status: that is a programming
    // error. An ABSENT router is the normal state — the state of every install
    // today — and must pass straight through.
    if (destinationConnectionIds === undefined) {
      const { destinations, ...choice } = await this.narrowToChosenShop(
        orderId,
        scope,
        sourceConnectionId,
        eligible
      );
      return { destinations: await build(destinations), ...choice };
    }

    const requested = new Set(destinationConnectionIds);
    const filtered = await build(eligible.filter(({ connectionId }) => requested.has(connectionId)));
    const resolvedIds = new Set(filtered.map(({ connectionId }) => connectionId));

    // Source-echo ids are excluded from the unresolved set, and that exclusion
    // is load-bearing rather than cosmetic: source exclusion runs BEFORE the
    // filter, so an id naming the source was dropped BY DESIGN and is not an
    // unreachable connection. Reporting it as one — in the warn or in the
    // exception message — would tell an operator a connection is unreachable
    // when the router in fact routed the order back to where it came from.
    //
    // Deduped through the requested Set, so a repeated id is named once.
    const unresolved = [...requested].filter(
      (id) => id !== sourceConnectionId && !resolvedIds.has(id)
    );

    // #2397 ruling 6 — a narrowed fan-out is never silent. Without this an
    // operator cannot tell a working router from a broken connection.
    //
    // Only the PARTIAL narrowing is warned here; a fully-unresolved decision
    // carries the same ids into the exception instead, so it is reported
    // exactly once rather than warned and thrown about.
    if (unresolved.length > 0 && filtered.length > 0) {
      this.logger.warn(
        `Routing decision for source connection ${sourceConnectionId} named ` +
          `${requested.size} destination(s); ${filtered.length} resolved. Unresolved ` +
          `(unknown, inactive, or not OrderProcessorManager-capable): [${unresolved.join(', ')}]`
      );
    }

    // Always reported once a filter was supplied (#2704). The pre-#2704 rule
    // returned the ids only when NOTHING resolved, which made the partial case
    // — the order mirroring to fewer destinations than routing asked for —
    // structurally invisible to the caller and therefore to the operator.
    //
    // "Everything resolved" and "only the source was named" are still told
    // apart, and now by the caller rather than by this return: both yield `[]`
    // here, and `syncOrder` distinguishes them by whether `destinations` is
    // empty, which is the fact that actually separates the two.
    return { destinations: filtered, unresolvedRequestedIds: unresolved };
  }

  /**
   * Validate and map order status string to OrderStatus type
   *
   * Ensures type safety when mapping from Order (string status) to OrderCreate (OrderStatus union).
   * Defaults to 'pending' if status is not recognized.
   */
  private validateOrderStatus(status: string): OrderCreate['status'] {
    if (OrderStatusValues.includes(status as OrderCreate['status'])) {
      return status as OrderCreate['status'];
    }
    this.logger.warn(`Unknown order status: ${status}, defaulting to 'pending'`);
    return 'pending';
  }
}

/**
 * The component lines of bundles OpenLinker expanded: a physical line whose
 * parent is a commercial line of ANOTHER product. A multipack of the same
 * product is the shop's own line and stays out.
 */
function bundleComponentLines(request: OrderSyncRequest): SaleDecrementLineInput[] {
  const parents = new Map(request.order.items.map((item) => [item.id, item]));
  const lines: SaleDecrementLineInput[] = [];
  for (const item of request.physicalItems ?? []) {
    if (item.quantity <= 0 || isUnmatchedProductId(item.productId)) continue;
    const classified = classifySaleLine(item, parents);
    if (classified.bundleProductId === undefined) continue;
    lines.push({
      orderLineId: item.id,
      productId: item.productId,
      productVariantId: item.variantId ?? null,
      quantity: item.quantity,
      ...classified,
    });
  }
  return lines;
}
