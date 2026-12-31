/**
 * Handler Registration Service
 *
 * Registers all sync job handlers with the handler registry on module initialization.
 * This service ensures handlers are registered before the job runner starts processing.
 *
 * @module apps/worker/src/sync/handlers
 */
import type { OnModuleInit } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { SyncJobHandlerRegistry } from './sync-job-handler.registry';
import { InventoryPropagateToMarketplacesHandler } from './inventory-propagate-to-marketplaces.handler';
import { OrdersPollHandler } from './orders-poll.handler';
import { NotificationsDrainHandler } from './notifications-drain.handler';
import { OrdersImportHandler } from './orders-import.handler';
import { MarketplaceOrderSyncHandler } from './marketplace-order-sync.handler';
import { MarketplaceOrderFxStampHandler } from './marketplace-order-fx-stamp.handler';
import { MarketplaceOrderFxStampSweepHandler } from './marketplace-order-fx-stamp-sweep.handler';
import { MarketplaceReturnsPollHandler } from './marketplace-returns-poll.handler';
import { MarketplaceBuyerMessagesPollHandler } from './marketplace-buyer-messages-poll.handler';
import { MarketplaceReturnSyncHandler } from './marketplace-return-sync.handler';
import { MarketplaceReturnsStatusSyncHandler } from './marketplace-returns-status-sync.handler';
import { ReturnsOrphanReconcileHandler } from './returns-orphan-reconcile.handler';
import { OrdersTaxRateBackfillHandler } from './orders-tax-rate-backfill.handler';
import { AnalyticsCurrencyRecalculateHandler } from './analytics-currency-recalculate.handler';
import { OrdersExportHandler } from './orders-export.handler';
import { MarketplaceOfferQuantityUpdateHandler } from './marketplace-offer-quantity-update.handler';
import { MarketplaceOfferQuantityReconcileHandler } from './marketplace-offer-quantity-reconcile.handler';
import { MarketplaceOfferFieldUpdateHandler } from './marketplace-offer-field-update.handler';
import { PriceChangeApplyHandler } from './price-change-apply.handler';
import { MarketplaceOfferCreateHandler } from './marketplace-offer-create.handler';
import { MarketplaceOfferPollCreationStatusHandler } from './marketplace-offer-poll-creation-status.handler';
import { MarketplaceOffersSyncHandler } from './marketplace-offers-sync.handler';
import { MarketplaceOfferStatusSyncHandler } from './marketplace-offer-status-sync.handler';
import { MarketplaceOfferRefreshSnapshotHandler } from './marketplace-offer-refresh-snapshot.handler';
import { MarketplaceOfferStockRestoreHandler } from './marketplace-offer-stock-restore.handler';
import { OrderPaymentWritebackHandler } from './order-payment-writeback.handler';
import { MarketplaceOfferPauseStaleHandler } from './marketplace-offer-pause-stale.handler';
import { MarketplaceOfferPauseStaleSweepHandler } from './marketplace-offer-pause-stale-sweep.handler';
import { SubiektBridgeReachabilitySweepHandler } from './subiekt-bridge-reachability-sweep.handler';
import { MarketplaceShipmentStatusSyncHandler } from './marketplace-shipment-status-sync.handler';
import { MarketplaceShipmentSyncByExternalIdHandler } from './marketplace-shipment-sync-by-external-id.handler';
import { ShippingShipmentNotifyDispatchedHandler } from './shipping-shipment-notify-dispatched.handler';
import { ShippingCourierPickupStatusPollHandler } from './shipping-courier-pickup-status-poll.handler';
import { MarketplaceFulfillmentStatusSyncHandler } from './marketplace-fulfillment-status-sync.handler';
import { FulfillmentWorkStatusSyncHandler } from './fulfillment-work-status-sync.handler';
import { MasterProductSyncHandler } from './master-product-sync.handler';
import { MasterProductSyncBatchHandler } from './master-product-sync-batch.handler';
import { MasterInventorySyncHandler } from './master-inventory-sync.handler';
import { MasterInventorySyncBatchHandler } from './master-inventory-sync-batch.handler';
import { AutoMatchVariantsHandler } from './auto-match-variants.handler';
import { MasterInventorySyncAllHandler } from './master-inventory-sync-all.handler';
import { MasterProductSyncAllHandler } from './master-product-sync-all.handler';
import { MasterProductSyncDeltaHandler } from './master-product-sync-delta.handler';
import { MasterProductReconcileHandler } from './master-product-reconcile.handler';
import { InventoryProvenanceBackfillHandler } from './inventory-provenance-backfill.handler';
import { ReservationExpiryHandler } from './reservation-expiry.handler';
import { ReservationShortfallHandler } from './reservation-shortfall.handler';
import { ReservationConsumeHandler } from './reservation-consume.handler';
import { OrdersAwaitingShopResumeHandler } from './orders-awaiting-shop-resume.handler';
import { OrdersHoldsReconcileHandler } from './orders-holds-reconcile.handler';
import { PickupPointRefreshHandler } from './pickup-point-refresh.handler';
import { ShopProductPublishHandler } from './shop-product-publish.handler';
import { AutomationTriggerDeadlineSweepHandler } from './automation-trigger-deadline-sweep.handler';
import { ShopProductStatusSyncHandler } from './shop-product-status-sync.handler';
import { ShopCatalogueStreamHandler } from './shop-catalogue-stream.handler';
import { ShopProductLinkHandler } from './shop-product-link.handler';
import { DestinationTaxonomySyncHandler } from './destination-taxonomy-sync.handler';
import { InvoicingIssueHandler } from './invoicing-issue.handler';
import { InvoicingMarketplaceUploadHandler } from './invoicing-marketplace-upload.handler';
import { FiscalizationRegisterHandler } from './fiscalization-register.handler';
import { FiscalizationRegistrationReconcileHandler } from './fiscalization-registration-reconcile.handler';
import { RegulatoryStatusReconcileHandler } from './regulatory-status-reconcile.handler';
import { OfflineResubmitHandler } from './offline-resubmit.handler';
import { PendingRecoveryHandler } from './pending-recovery.handler';
import { PaymentStatusRefreshHandler } from './payment-status-refresh.handler';
import { FulfillmentWorkDispatchHandler } from './fulfillment-work-dispatch.handler';
import { FulfillmentWorkAutoDispatchHandler } from './fulfillment-work-auto-dispatch.handler';
import { FulfillmentWorkRouteHandler } from './fulfillment-work-route.handler';
import { FulfillmentWorkRelaySweepHandler } from './fulfillment-work-relay-sweep.handler';
import { FulfillmentWorkStatusPollHandler } from './fulfillment-work-status-poll.handler';
import { FulfillmentWorkRerouteSweepHandler } from './fulfillment-work-reroute-sweep.handler';
import { MarketplaceSourceFulfillmentStatusSyncHandler } from './marketplace-source-fulfillment-status-sync.handler';
import { FulfillmentWorkTimeoutSweepHandler } from './fulfillment-work-timeout-sweep.handler';
import { FulfillmentRoutingReapSweepHandler } from './fulfillment-routing-reap-sweep.handler';
import { SalesDocumentBatchRunHandler } from './sales-document-batch-run.handler';
import { SalesDocumentRulesReevaluateHandler } from './sales-document-rules-reevaluate.handler';
import { SalesDocumentBatchTickHandler } from './sales-document-batch-tick.handler';
import { InventorySaleDecrementHandler } from './inventory-sale-decrement.handler';
import { InventorySaleDecrementReconcileSweepHandler } from './inventory-sale-decrement-reconcile-sweep.handler';

@Injectable()
export class HandlerRegistrationService implements OnModuleInit {
  constructor(
    private readonly handlerRegistry: SyncJobHandlerRegistry,
    private readonly inventoryPropagateHandler: InventoryPropagateToMarketplacesHandler,
    private readonly inventoryProvenanceBackfillHandler: InventoryProvenanceBackfillHandler,
    private readonly reservationExpiryHandler: ReservationExpiryHandler,
    private readonly reservationShortfallHandler: ReservationShortfallHandler,
    private readonly reservationConsumeHandler: ReservationConsumeHandler,
    private readonly ordersHoldsReconcileHandler: OrdersHoldsReconcileHandler,
    private readonly ordersAwaitingShopResumeHandler: OrdersAwaitingShopResumeHandler,
    private readonly marketplaceOrdersPollHandler: OrdersPollHandler,
    private readonly notificationsDrainHandler: NotificationsDrainHandler,
    private readonly marketplaceOrdersImportHandler: OrdersImportHandler,
    private readonly marketplaceOrderSyncHandler: MarketplaceOrderSyncHandler,
    private readonly marketplaceOrderFxStampHandler: MarketplaceOrderFxStampHandler,
    private readonly marketplaceOrderFxStampSweepHandler: MarketplaceOrderFxStampSweepHandler,
    private readonly marketplaceReturnsPollHandler: MarketplaceReturnsPollHandler,
    private readonly marketplaceBuyerMessagesPollHandler: MarketplaceBuyerMessagesPollHandler,
    private readonly marketplaceReturnSyncHandler: MarketplaceReturnSyncHandler,
    private readonly marketplaceReturnsStatusSyncHandler: MarketplaceReturnsStatusSyncHandler,
    private readonly returnsOrphanReconcileHandler: ReturnsOrphanReconcileHandler,
    private readonly ordersTaxRateBackfillHandler: OrdersTaxRateBackfillHandler,
    private readonly analyticsCurrencyRecalculateHandler: AnalyticsCurrencyRecalculateHandler,
    private readonly ordersExportHandler: OrdersExportHandler,
    private readonly marketplaceOfferQuantityUpdateHandler: MarketplaceOfferQuantityUpdateHandler,
    private readonly marketplaceOfferQuantityReconcileHandler: MarketplaceOfferQuantityReconcileHandler,
    private readonly marketplaceOfferFieldUpdateHandler: MarketplaceOfferFieldUpdateHandler,
    private readonly priceChangeApplyHandler: PriceChangeApplyHandler,
    private readonly marketplaceOfferCreateHandler: MarketplaceOfferCreateHandler,
    private readonly marketplaceOfferPollCreationStatusHandler: MarketplaceOfferPollCreationStatusHandler,
    private readonly marketplaceOffersSyncHandler: MarketplaceOffersSyncHandler,
    private readonly marketplaceOfferStatusSyncHandler: MarketplaceOfferStatusSyncHandler,
    private readonly marketplaceOfferRefreshSnapshotHandler: MarketplaceOfferRefreshSnapshotHandler,
    private readonly marketplaceOfferStockRestoreHandler: MarketplaceOfferStockRestoreHandler,
    private readonly marketplaceOfferPauseStaleHandler: MarketplaceOfferPauseStaleHandler,
    private readonly marketplaceOfferPauseStaleSweepHandler: MarketplaceOfferPauseStaleSweepHandler,
    private readonly subiektBridgeReachabilitySweepHandler: SubiektBridgeReachabilitySweepHandler,
    private readonly marketplaceShipmentStatusSyncHandler: MarketplaceShipmentStatusSyncHandler,
    private readonly marketplaceShipmentSyncByExternalIdHandler: MarketplaceShipmentSyncByExternalIdHandler,
    private readonly shippingShipmentNotifyDispatchedHandler: ShippingShipmentNotifyDispatchedHandler,
    private readonly shippingCourierPickupStatusPollHandler: ShippingCourierPickupStatusPollHandler,
    private readonly marketplaceFulfillmentStatusSyncHandler: MarketplaceFulfillmentStatusSyncHandler,
    private readonly fulfillmentWorkStatusSyncHandler: FulfillmentWorkStatusSyncHandler,
    private readonly masterProductSyncHandler: MasterProductSyncHandler,
    private readonly masterProductSyncBatchHandler: MasterProductSyncBatchHandler,
    private readonly masterInventorySyncHandler: MasterInventorySyncHandler,
    private readonly masterInventorySyncBatchHandler: MasterInventorySyncBatchHandler,
    private readonly autoMatchVariantsHandler: AutoMatchVariantsHandler,
    private readonly masterInventorySyncAllHandler: MasterInventorySyncAllHandler,
    private readonly masterProductSyncAllHandler: MasterProductSyncAllHandler,
    private readonly masterProductSyncDeltaHandler: MasterProductSyncDeltaHandler,
    private readonly masterProductReconcileHandler: MasterProductReconcileHandler,
    private readonly pickupPointRefreshHandler: PickupPointRefreshHandler,
    private readonly shopProductPublishHandler: ShopProductPublishHandler,
    private readonly automationTriggerDeadlineSweepHandler: AutomationTriggerDeadlineSweepHandler,
    private readonly shopProductStatusSyncHandler: ShopProductStatusSyncHandler,
    private readonly shopCatalogueStreamHandler: ShopCatalogueStreamHandler,
    private readonly shopProductLinkHandler: ShopProductLinkHandler,
    private readonly destinationTaxonomySyncHandler: DestinationTaxonomySyncHandler,
    private readonly invoicingIssueHandler: InvoicingIssueHandler,
    private readonly invoicingMarketplaceUploadHandler: InvoicingMarketplaceUploadHandler,
    private readonly fiscalizationRegisterHandler: FiscalizationRegisterHandler,
    private readonly regulatoryStatusReconcileHandler: RegulatoryStatusReconcileHandler,
    private readonly offlineResubmitHandler: OfflineResubmitHandler,
    private readonly pendingRecoveryHandler: PendingRecoveryHandler,
    private readonly paymentStatusRefreshHandler: PaymentStatusRefreshHandler,
    private readonly fulfillmentWorkDispatchHandler: FulfillmentWorkDispatchHandler,
    private readonly fulfillmentWorkAutoDispatchHandler: FulfillmentWorkAutoDispatchHandler,
    private readonly fulfillmentWorkRouteHandler: FulfillmentWorkRouteHandler,
    private readonly fulfillmentWorkTimeoutSweepHandler: FulfillmentWorkTimeoutSweepHandler,
    private readonly salesDocumentBatchTickHandler: SalesDocumentBatchTickHandler,
    private readonly salesDocumentBatchRunHandler: SalesDocumentBatchRunHandler,
    private readonly salesDocumentRulesReevaluateHandler: SalesDocumentRulesReevaluateHandler,
    private readonly fulfillmentWorkRelaySweepHandler: FulfillmentWorkRelaySweepHandler,
    private readonly fulfillmentWorkStatusPollHandler: FulfillmentWorkStatusPollHandler,
    private readonly inventorySaleDecrementHandler: InventorySaleDecrementHandler,
    private readonly fulfillmentWorkRerouteSweepHandler: FulfillmentWorkRerouteSweepHandler,
    private readonly inventorySaleDecrementReconcileSweepHandler: InventorySaleDecrementReconcileSweepHandler,
    // Appended LAST so the positional construction in the registration spec
    // keeps every earlier handler in its slot.
    private readonly marketplaceSourceFulfillmentStatusSyncHandler: MarketplaceSourceFulfillmentStatusSyncHandler,
    private readonly fulfillmentRoutingReapSweepHandler: FulfillmentRoutingReapSweepHandler,
    // #3963. Appended LAST, like every handler above, for the positional spec.
    private readonly orderPaymentWritebackHandler: OrderPaymentWritebackHandler,
    // Appended LAST, like every handler above, for the positional spec.
    private readonly fiscalizationRegistrationReconcileHandler: FiscalizationRegistrationReconcileHandler
  ) {}

  onModuleInit(): void {
    // Every registration declares its ADR-050 concurrency lane (#2278). The
    // lane is chosen by cost-of-starvation, never by I/O shape or bounded
    // context — the authoritative table is ADR-050 decision 1, now 17 realtime /
    // 30 bulk / 5 fiscal / 7 fan-out across 59 job types. Amendments since the
    // ADR: `fiscalization.register` joined `fiscal` (#2156),
    // `inventory.provenance.backfill` joined `bulk` (#2317), the three returns
    // types joined realtime/bulk/fan-out (#2330), `returns.orphan.reconcile`
    // joined `bulk` (#2332), `orders.taxRate.backfill` joined `bulk` (#2440),
    // the two sweep-triggered master children moved to `bulk` (#2594),
    // `master.product.syncBatch` joined `bulk` as a catalogue-sweep child like
    // them (#2593) and `master.inventory.syncBatch` beside it (#2648),
    // `orders.holds.reconcile` joined `bulk` (#2340, Wave 2 body A), the three
    // reservation sweeps joined `bulk` (#2346 / #2347 / #2349, Wave 2 body B),
    // `automation.trigger.deadlineSweep` joined `bulk` (#2360, Wave 2 body D),
    // and `marketplace.offerQuantity.reconcile` joined `bulk` as a scan-style
    // pass over adapter-internal pending state (#2621). #2609 left the tally
    // alone: it raised the `fan-out` lane's caps instead of moving a job out of
    // it. `fulfillment.work.timeoutSweep` joined `bulk` (#2712) and
    // `fulfillment.work.relaySweep` beside it (#2728) — both cron-paced
    // reconcilers over work that is already stalled by definition — and
    // `fulfillment.work.rerouteSweep` (#3485) is a third, over orders held
    // because routing could not place them, and `fulfillment.routing.reapSweep`
    // (#2731) a fourth, over routing decisions stranded past their TTL.
    // `fulfillment.work.autoDispatch` (#3340, closing #2729) and
    // `marketplace.sourceFulfillment.statusSync` joined `bulk` beside its
    // destination-side twin (ADR-012 amendment).
    // `inventory.saleDecrement` (#3453) are the newest `realtime` members —
    // both NEW job types. The tripwire in `handler-registration.service.spec.ts`
    // is the authority on these counts — this comment had drifted from it
    // before #2330, and again before #2728, which is why it is restated here
    // rather than only appended to. `salesDocument.batch.tick` and
    // `salesDocument.batch.run` (#3583) are the newest `bulk` members.

    // Register generic marketplace handlers (Option B)
    this.handlerRegistry.register(
      'marketplace.orders.poll',
      this.marketplaceOrdersPollHandler,
      'fan-out'
    );
    // A date-window import page (#4228). `bulk`: a history walk is paced work nobody
    // waits on, and it must never take a `realtime` slot from a buyer's order.
    this.handlerRegistry.register(
      'marketplace.orders.import',
      this.marketplaceOrdersImportHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.order.sync',
      this.marketplaceOrderSyncHandler,
      'realtime'
    );
    // Pull-based inbound notifications (#4179). 'fan-out', like the orders poll
    // it shortens: cron-paced, makes one queue read and enqueues children; the
    // children it routes ('marketplace.order.sync') run in 'realtime'.
    this.handlerRegistry.register(
      'marketplace.notifications.drain',
      this.notificationsDrainHandler,
      'fan-out'
    );
    // Per-order reporting-currency stamp: bounded retry + hourly reconcile (#2125).
    this.handlerRegistry.register(
      'marketplace.order.fxStamp',
      this.marketplaceOrderFxStampHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.order.fxStampSweep',
      this.marketplaceOrderFxStampSweepHandler,
      'bulk'
    );
    // Returns ingestion (#2330). The lanes mirror the order path they were
    // modelled on, and for the same cost-of-starvation reason: discovery fans
    // out (`fan-out`), the per-return child is the unit a buyer is waiting on
    // (`realtime`), and the lifecycle re-read is a paced background sweep whose
    // lateness costs nobody a request (`bulk`).
    this.handlerRegistry.register(
      'marketplace.returns.poll',
      this.marketplaceReturnsPollHandler,
      'fan-out'
    );
    // Buyer messages (#3608): one sweep per connection, cron-paced like the
    // returns discovery poll, so the same `fan-out` lane.
    this.handlerRegistry.register(
      'marketplace.buyerMessages.poll',
      this.marketplaceBuyerMessagesPollHandler,
      'fan-out'
    );
    this.handlerRegistry.register(
      'marketplace.return.sync',
      this.marketplaceReturnSyncHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.returns.statusSync',
      this.marketplaceReturnsStatusSyncHandler,
      'bulk'
    );
    // Orphan re-attribution (#2332). `bulk`, and the cost-of-starvation reasoning is
    // sharper here than for its siblings: this pass is catch-up work whose lateness costs
    // nobody a request, and the pass that RESOLVES its orphans is `realtime` order
    // ingestion — so it must never contend with the very work that gives it something to
    // do.
    this.handlerRegistry.register(
      'returns.orphan.reconcile',
      this.returnsOrphanReconcileHandler,
      'bulk'
    );
    // OMS fulfilment progress ingress (#2400). `realtime`, by ADR-050's
    // cost-of-starvation rule: an executor's progress report is WAITED ON — a
    // picker is standing at a station and the worklist shows stale counters
    // until it drains — which is the same argument that puts inbound order sync
    // on this lane. It outranks the "core-owned internal pass" instinct that
    // would suggest `bulk`, because that instinct is about who ENQUEUES the job,
    // and the lane is about who is hurt when it is late.
    //
    // Distinct from `marketplace.fulfillment.statusSync` (#834) above, which is
    // the shipping context's OMP read-back and shares nothing with this but a word.
    this.handlerRegistry.register(
      'fulfillment.work.statusSync',
      this.fulfillmentWorkStatusSyncHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.offers.sync',
      this.marketplaceOffersSyncHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.offerQuantity.update',
      this.marketplaceOfferQuantityUpdateHandler,
      'realtime'
    );
    // Steady-state reconcile of outstanding async quantity acks (#2621) —
    // a scan-style pass over adapter-internal pending state, same shape as
    // the other `*.sync`/`*Sweep` bulk passes below.
    this.handlerRegistry.register(
      'marketplace.offerQuantity.reconcile',
      this.marketplaceOfferQuantityReconcileHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.offer.updateFields',
      this.marketplaceOfferFieldUpdateHandler,
      'realtime'
    );
    // #3144, ADR-072 decision 8/9. `bulk`, not `realtime`: like
    // `marketplace.offer.create`, this is single-unit work that can arrive up
    // to N wide from a bulk-accept wave (#3145/#3148) — the operator-wave
    // shape ADR-050 decision 1 assigns to `bulk`, not the single-item
    // "someone is waiting on this" shape `realtime` is for.
    this.handlerRegistry.register(
      'pricing.propagateToMarketplaces',
      this.priceChangeApplyHandler,
      'bulk'
    );
    // Operator-wave child: single-unit work, but arrives up to 1000 wide —
    // `bulk` is ADR-050 decision 1's most consequential assignment.
    this.handlerRegistry.register(
      'marketplace.offer.create',
      this.marketplaceOfferCreateHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.offer.pollCreationStatus',
      this.marketplaceOfferPollCreationStatusHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.offer.statusSync',
      this.marketplaceOfferStatusSyncHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.offer.refreshSnapshot',
      this.marketplaceOfferRefreshSnapshotHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.offer.stockRestore',
      this.marketplaceOfferStockRestoreHandler,
      'realtime'
    );
    // #3963: a shop showing a paid order as unpaid holds up the warehouse, so
    // the cost of starvation is a buyer's parcel - `realtime`, like the
    // stock restore above.
    this.handlerRegistry.register(
      'order.paymentWriteback.push',
      this.orderPaymentWritebackHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.offer.pauseStale',
      this.marketplaceOfferPauseStaleHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.offer.pauseStaleSweep',
      this.marketplaceOfferPauseStaleSweepHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'subiekt.bridge.reachabilitySweep',
      this.subiektBridgeReachabilitySweepHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.shipment.statusSync',
      this.marketplaceShipmentStatusSyncHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'marketplace.shipment.syncByExternalId',
      this.marketplaceShipmentSyncByExternalIdHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'marketplace.fulfillment.statusSync',
      this.marketplaceFulfillmentStatusSyncHandler,
      'bulk'
    );
    // The source-side twin of the read-back above (ADR-012 amendment), laned
    // the same and for the same reason: a paced scan whose subject is a parcel
    // that has already shipped, so one tick of delay costs nobody a request,
    // while every candidate costs a marketplace readback.
    this.handlerRegistry.register(
      'marketplace.sourceFulfillment.statusSync',
      this.marketplaceSourceFulfillmentStatusSyncHandler,
      'bulk'
    );
    // `realtime`, on ADR-050's cost-of-starvation rule: a buyer is waiting to
    // be told their parcel is on its way, and the marketplace's own dispatch
    // clock is running. Not `bulk` - this is the outbound half of a sale, not
    // a paced reconcile.
    this.handlerRegistry.register(
      'shipping.shipment.notifyDispatched',
      this.shippingShipmentNotifyDispatchedHandler,
      'realtime'
    );
    // #831: an operator is waiting on a same-day courier; not a paced sweep.
    this.handlerRegistry.register(
      'shipping.courierPickup.statusPoll',
      this.shippingCourierPickupStatusPollHandler,
      'realtime'
    );

    // Register generic master handlers (Option B)
    this.handlerRegistry.register(
      'master.product.syncByExternalId',
      this.masterProductSyncHandler,
      'realtime'
    );
    this.handlerRegistry.register(
      'master.inventory.syncByExternalId',
      this.masterInventorySyncHandler,
      'realtime'
    );

    // Same two handlers again, under the sweep-triggered job types (#2594).
    // A webhook says "this one product changed and someone is waiting"; a
    // sweep says "re-read the catalogue, a budget of children at a time".
    // Cost-of-starvation differs, so ADR-050 requires a different lane, and a
    // lane is declared per job type at registration — hence one handler, two
    // types. This is what stops a catalogue cycle from filling the realtime
    // lane's per-scope slots ahead of a buyer's order.
    this.handlerRegistry.register(
      'master.product.syncFromSweep',
      this.masterProductSyncHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'master.inventory.syncFromSweep',
      this.masterInventorySyncHandler,
      'bulk'
    );

    // Register auto-match variants handler
    this.handlerRegistry.register(
      'master.variants.autoMatch',
      this.autoMatchVariantsHandler,
      'bulk'
    );

    // Register master inventory sync all handler (periodic full sync)
    this.handlerRegistry.register(
      'master.inventory.syncAll',
      this.masterInventorySyncAllHandler,
      'fan-out'
    );

    // Batched catalogue read (#2593). `bulk`, for the same reason the
    // sweep-triggered per-product children above are: it is a catalogue-sweep
    // child, arriving a budget wide, and ADR-050 picks the lane by cost of
    // starvation, not by the work the body does. It must not be able to fill
    // the realtime lane's per-scope slots ahead of a buyer's order.
    this.handlerRegistry.register(
      'master.product.syncBatch',
      this.masterProductSyncBatchHandler,
      'bulk'
    );

    // Batched stock read (#2648). Same lane and same reason as the batched
    // catalogue read above: a sweep child, arriving a budget wide.
    this.handlerRegistry.register(
      'master.inventory.syncBatch',
      this.masterInventorySyncBatchHandler,
      'bulk'
    );

    // Register master product sync all handler (catalog discovery / periodic full sync)
    this.handlerRegistry.register(
      'master.product.syncAll',
      this.masterProductSyncAllHandler,
      'fan-out'
    );
    this.handlerRegistry.register(
      'master.product.syncDelta',
      this.masterProductSyncDeltaHandler,
      'fan-out'
    );
    this.handlerRegistry.register(
      'master.product.reconcile',
      this.masterProductReconcileHandler,
      'fan-out'
    );

    // Register pickup-point background-refresh handler (#849, daily re-warm)
    this.handlerRegistry.register(
      'shipping.pickupPoint.refreshFrequent',
      this.pickupPointRefreshHandler,
      'bulk'
    );

    // Register inventory propagate to marketplaces handler.
    //
    // Stays `fan-out`, and #2609 confirmed rather than moved it. The job makes
    // no marketplace call of its own; it reads stock and enqueues one realtime
    // quantity write per mapped destination. Its cost of starvation is the same
    // whichever trigger produced it - a webhook and the inventory sweep both
    // discover real stock drift, and on a master with no stock webhook the
    // sweep is the only thing that discovers it at all - so #2594's
    // split-by-trigger has nothing to separate here. The serialisation #2609
    // fixed was the scope and the lane cap, not the lane.
    this.handlerRegistry.register(
      'inventory.propagateToMarketplaces',
      this.inventoryPropagateHandler,
      'fan-out'
    );

    // Register the connection-provenance backfill (#2317, ADR-058 step (ii)).
    //
    // `bulk`, not `fan-out`: it enqueues no children at all — it does the work
    // itself in one bounded local UPDATE — and `fan-out`'s whole subject is a
    // job whose cost is the wave it emits. It is also nothing a buyer waits on,
    // so it must never share `realtime`'s slots.
    this.handlerRegistry.register(
      'inventory.provenance.backfill',
      this.inventoryProvenanceBackfillHandler,
      'bulk'
    );
    // `bulk` (#2340): a periodic local-only repair of a DISPLAY cache. Nothing
    // a buyer waits on, and the gates it does NOT feed read `order_holds`
    // directly — so starving it costs a stale badge, never a wrong decision.
    this.handlerRegistry.register(
      'orders.holds.reconcile',
      this.ordersHoldsReconcileHandler,
      'bulk'
    );
    // `bulk` (#4671): it only finds and enqueues; each order then runs in its own lane.
    this.handlerRegistry.register(
      'orders.awaitingShop.resume',
      this.ordersAwaitingShopResumeHandler,
      'bulk'
    );

    // Register the reservation expiry sweep (#2346, REVIEW C1).
    //
    // `bulk`, for the same reason the provenance backfill is: it enqueues no
    // children and does its work in bounded local writes, so `fan-out` — whose
    // subject is a job whose cost is the wave it emits — would be the wrong
    // profile. Nothing a buyer waits on, so it must never share `realtime`'s
    // slots; and a saturated `bulk` lane delaying it is harmless, because a hold
    // examined a tick later is a hold that stayed held, which is the safe
    // direction.
    this.handlerRegistry.register(
      'inventory.reservations.expire',
      this.reservationExpiryHandler,
      'bulk'
    );

    // Register the reservation SHORTFALL reconciler (#2349).
    //
    // `bulk`, for the same reason as its two reservation siblings: it enqueues
    // no children and does its work in bounded local writes, so `fan-out` —
    // whose subject is a job whose cost is the wave it emits — would be the
    // wrong profile. And a saturated `bulk` lane delaying it is harmless in the
    // safe direction: this pass REPAIRS nothing and PUBLISHES nothing, so a
    // tick's delay costs only the latency of naming a shortfall an operator
    // cannot act on any faster anyway.
    this.handlerRegistry.register(
      'inventory.reservations.shortfall',
      this.reservationShortfallHandler,
      'bulk'
    );

    // Register the reservation consume sweep (#2347, REVIEW C8).
    //
    // `bulk`, for the same reason as its expiry sibling: it enqueues no children
    // and does its work in bounded local writes, so `fan-out` — whose subject is
    // a job whose cost is the wave it emits — would be the wrong profile. And a
    // saturated `bulk` lane delaying it is harmless in the safe direction: a
    // shipment consumed a tick later is stock released a tick later, never stock
    // oversold.
    this.handlerRegistry.register(
      'inventory.reservations.consume',
      this.reservationConsumeHandler,
      'bulk'
    );

    // Register shop product publish handler (#1042, ADR-024) — operator-wave
    // child, same `bulk` reasoning as marketplace.offer.create.
    this.handlerRegistry.register('shop.product.publish', this.shopProductPublishHandler, 'bulk');
    // `bulk`: a page of automation evaluations is background work whose delay
    // costs nothing a buyer can see, and it must never crowd out `realtime`.
    this.handlerRegistry.register(
      'automation.trigger.deadlineSweep',
      this.automationTriggerDeadlineSweepHandler,
      'bulk',
    );
    // Catalogue to shop, one pass per connection (#4710). `fan-out`: it reads locally and
    // enqueues the publishes, like `master.product.syncAll`.
    this.handlerRegistry.register(
      'shop.catalogue.stream',
      this.shopCatalogueStreamHandler,
      'fan-out'
    );
    // Products a shop already has, linked to the catalogue (#4729). `bulk`: it reads a
    // whole shop, and nobody waits for the answer.
    this.handlerRegistry.register('shop.product.link', this.shopProductLinkHandler, 'bulk');
    // Register shop product status-sync handler (#1845)
    this.handlerRegistry.register(
      'shop.product.statusSync',
      this.shopProductStatusSyncHandler,
      'bulk',
    );
    // Register destination-taxonomy projection refresh (#1979, ADR-037)
    this.handlerRegistry.register(
      'destination.taxonomy.sync',
      this.destinationTaxonomySyncHandler,
      'bulk',
    );

    // Register invoicing issue handler (OL #1120 — auto-issue trigger)
    this.handlerRegistry.register('invoicing.issue', this.invoicingIssueHandler, 'fiscal');
    // Marketplace document upload (#3549): a follow-up to a committed document that
    // nobody waits on, and the call spends the MARKETPLACE's rate limit, so it must
    // never hold a `fiscal` or `realtime` slot.
    this.handlerRegistry.register(
      'invoicing.marketplaceUpload',
      this.invoicingMarketplaceUploadHandler,
      'bulk'
    );
    // Register fiscalization register handler (#2156 — auto-issue cross-capability
    // gate). Post-ADR-050 registration; `fiscal` by the cost-of-starvation rule
    // (deadline-bearing, at-most-once) — the ADR's lane table is amended in #2278.
    this.handlerRegistry.register(
      'fiscalization.register',
      this.fiscalizationRegisterHandler,
      'fiscal'
    );
    // Automatic re-check of in-doubt fiscal registrations. `bulk`, not `fiscal`:
    // the sale is already handed over and nobody waits on this tick - a late
    // check only delays a status change an operator can also force by hand.
    this.handlerRegistry.register(
      'fiscalization.registration.reconcile',
      this.fiscalizationRegistrationReconcileHandler,
      'bulk'
    );
    // Batch issuing (#3583). Both `bulk`: the tick is a cron-paced read of
    // schedules, and a run is orchestration of local reads and enqueues. The
    // documents themselves are the `invoicing.issue` / `fiscalization.register`
    // jobs a run enqueues, which stay on `fiscal` - so a month-end run of
    // thousands of orders never holds a fiscal slot a buyer's document waits on.
    this.handlerRegistry.register(
      'salesDocument.batch.tick',
      this.salesDocumentBatchTickHandler,
      'bulk'
    );
    this.handlerRegistry.register(
      'salesDocument.batch.run',
      this.salesDocumentBatchRunHandler,
      'bulk'
    );
    // Rule re-evaluation (#4488): `bulk`, like the batch run - local reads and
    // enqueues of the ordinary issuance jobs, which stay on `fiscal`.
    this.handlerRegistry.register(
      'invoicing.salesDocumentRules.reevaluate',
      this.salesDocumentRulesReevaluateHandler,
      'bulk'
    );
    // Register KSeF regulatory-status reconciliation handler (#1121)
    this.handlerRegistry.register(
      'invoicing.regulatoryStatus.reconcile',
      this.regulatoryStatusReconcileHandler,
      'fiscal'
    );
    // Register offline-submission resubmission sweep handler (#1702)
    this.handlerRegistry.register(
      'invoicing.offlineSubmission.resubmit',
      this.offlineResubmitHandler,
      'fiscal'
    );
    // Register crash-recovery sweep handler (#1703)
    this.handlerRegistry.register(
      'invoicing.pendingRecovery.sweep',
      this.pendingRecoveryHandler,
      'fiscal'
    );
    // Register by-id payment-status refresh handler (#1354)
    this.handlerRegistry.register(
      'invoicing.paymentStatus.refreshByExternalId',
      this.paymentStatusRefreshHandler,
      'realtime'
    );

    // Tax-rate backfill sweep for pre-#2245 order_line_items rows (#2440).
    // 'bulk' lane: large-batch, resumable, non-realtime — the same class of
    // work the master product/inventory syncAll sweeps occupy.
    this.handlerRegistry.register(
      'orders.taxRate.backfill',
      this.ordersTaxRateBackfillHandler,
      'bulk'
    );

    // Fulfilment executor handshake (#2399, `W3a-10`).
    //
    // 'realtime' lane, chosen by ADR-050's rule — cost of starvation, never I/O
    // shape. A dispatch is the outbound "tell the holder to ship" for an order
    // that has just been routed: someone is waiting, and lateness costs a
    // shipment. That is the same class as `marketplace.order.sync`, not a paced
    // catalogue sweep. #2594's split-by-trigger has nothing to separate here —
    // one trigger, one cost — so the type stays single rather than gaining a
    // sweep-lane twin.
    this.handlerRegistry.register(
      'fulfillment.work.dispatch',
      this.fulfillmentWorkDispatchHandler,
      'realtime'
    );

    // Auto-dispatch (#3340, closing #2729). 'realtime' for the SAME ADR-050
    // reason its enqueuing sibling above is: someone (the packer at the
    // bench) is waiting on this, and lateness costs a shipment, not merely a
    // slow report.
    this.handlerRegistry.register(
      'fulfillment.work.autoDispatch',
      this.fulfillmentWorkAutoDispatchHandler,
      'realtime'
    );

    // Routing commit (#2395, `W3a-6`).
    //
    // 'realtime', for the same ADR-050 reason its dispatch sibling is, and NOT
    // 'bulk'. The core-owned-internal-pass instinct argues for `bulk` here, and
    // that instinct is about who ENQUEUES the job; the lane is about who is hurt
    // when it is late. Routing gates whether an order ships AT ALL, so starving
    // it behind a catalogue sweep delays every order's fulfilment — and
    // `bulk`'s per-scope cap is sized for work an operator tolerates being slow.
    // A late route is a late shipment.
    this.handlerRegistry.register(
      'fulfillment.work.route',
      this.fulfillmentWorkRouteHandler,
      'realtime'
    );

    // ADR-054's timeout-as-rejection sweep (#2712).
    //
    // 'bulk', and deliberately NOT the 'realtime' its two `fulfillment.work.*`
    // siblings take. ADR-050 picks by cost of starvation: a dispatch and a route
    // are outbound acts an order is waiting on, whereas this is a cron-paced
    // reconciler over work that is ALREADY STALLED BY DEFINITION — nobody is
    // waiting on it, and one more tick of delay on a dispatch that has been
    // silent for hours is immaterial. Putting a reaper in 'realtime' would let
    // it take a slot from an actual dispatch, which is the wrong trade in the
    // one direction that costs a shipment. Same profile and same reasoning as
    // `inventory.reservations.expire` above: it enqueues no children, makes no
    // platform call, and does its work in bounded local writes.
    this.handlerRegistry.register(
      'fulfillment.work.timeoutSweep',
      this.fulfillmentWorkTimeoutSweepHandler,
      'bulk'
    );

    // The dispatch-relay reconcile sweep (#2728). 'bulk', and the argument is
    // STRONGER here than for the timeout sweep above rather than copied from it.
    // ADR-050 picks by cost of starvation: every candidate has by construction
    // been unrelayed for at least the grace window, so a lane-slot's delay adds
    // minutes to a condition measured in hours. And unlike that reaper - which
    // makes no platform call at all - each candidate here fans a lifecycle relay
    // out to N participant adapters, which is precisely the heavy-outbound
    // profile 'bulk' exists for and the last thing that should hold a slot from
    // a queued 'fulfillment.work.dispatch'.
    this.handlerRegistry.register(
      'fulfillment.work.relaySweep',
      this.fulfillmentWorkRelaySweepHandler,
      'bulk'
    );

    // The status poll of a polling holder (Amazon MCF). 'bulk': a cron-paced
    // read of work already accepted, one holder call per work, nothing a buyer
    // waits on in seconds; the dispatch relay it triggers is best-effort and
    // backstopped by the relay sweep above.
    this.handlerRegistry.register(
      'fulfillment.work.statusPoll',
      this.fulfillmentWorkStatusPollHandler,
      'bulk'
    );

    // Routed-order sale decrement (#3453).
    //
    // 'realtime', by ADR-050's cost-of-starvation rule. Until this job runs, the
    // product master and every other marketplace still show the sold units as in
    // stock, so every minute of delay is a window in which the last unit can sell
    // twice. That is the class of `inventory.propagateToMarketplaces`'s urgency,
    // but this job makes ONE bounded write per line rather than emitting a wave,
    // so `fan-out` is the wrong profile; and it must not queue behind a
    // catalogue sweep in `bulk`. #2594's split-by-trigger has nothing to
    // separate: one trigger (a routing commit), one cost.
    this.handlerRegistry.register(
      'inventory.saleDecrement',
      this.inventorySaleDecrementHandler,
      'realtime'
    );

    // Reroute sweep for orders held because routing could not place them (#3485).
    //
    // 'bulk', like its timeout- and relay-sweep siblings: a cron-paced catch-up
    // over orders that have ALREADY been waiting (for stock, typically), so a
    // lane slot's delay adds minutes to a condition measured in hours. The heavy
    // part — the route itself — runs in the `fulfillment.work.route` children it
    // enqueues, on 'realtime', where routing always runs.
    this.handlerRegistry.register(
      'fulfillment.work.rerouteSweep',
      this.fulfillmentWorkRerouteSweepHandler,
      'bulk'
    );

    // Stranded-routing-decision reaper (#2731). 'bulk', for the timeout sweep's
    // reason: every candidate has by construction waited past the TTL, so a lane
    // slot's delay adds minutes to a condition measured in an hour or more, and
    // the pass makes no platform call. The re-route itself runs in the
    // `fulfillment.work.route` child it enqueues, on 'realtime'.
    this.handlerRegistry.register(
      'fulfillment.routing.reapSweep',
      this.fulfillmentRoutingReapSweepHandler,
      'bulk'
    );

    // The lost-enqueue backstop for the decrement above (#3629). 'bulk', where its
    // subject is 'realtime': the decrement is a sale a buyer is racing, whereas
    // every candidate here has by construction gone at least the grace window
    // without a job, so a lane slot's delay adds minutes to a condition that
    // otherwise never ends. One local insert per candidate, no platform call.
    this.handlerRegistry.register(
      'inventory.saleDecrement.reconcileSweep',
      this.inventorySaleDecrementReconcileSweepHandler,
      'bulk'
    );

    // Data Coverage currency-restatement driver (#2468). 'bulk' lane: an
    // operator-triggered batch repair that must never delay a queued
    // 'realtime' order sync or a 'fiscal' document — the same reasoning that
    // puts the offer-publish waves and the master sweeps there (ADR-050).
    this.handlerRegistry.register(
      'analytics.currency.recalculate',
      this.analyticsCurrencyRecalculateHandler,
      'bulk'
    );

    // Orders CSV/XLSX export (#3534, D35). 'bulk': a background export the
    // requesting operator is waiting on, but a query-then-write job rather
    // than a buyer-facing write — the same reasoning as the currency
    // restatement driver directly above, never 'realtime'.
    this.handlerRegistry.register('orders.export', this.ordersExportHandler, 'bulk');

    // Boot gate (ADR-050 D1 / ADR-051 D6): every JobTypeValues member must be
    // in the lane partition, or lane-aware claiming would strand its queued
    // rows silently. Throws (failing worker boot) naming the uncovered types.
    this.handlerRegistry.assertFullLaneCoverage();
  }
}
