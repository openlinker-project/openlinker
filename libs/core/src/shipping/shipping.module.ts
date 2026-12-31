/**
 * Shipping Module
 *
 * NestJS module for the shipping bounded context. Registers
 * `ShipmentOrmEntity` privately (via `TypeOrmModule.forFeature`) and binds
 * the concrete `ShipmentRepository` to `SHIPMENT_REPOSITORY_TOKEN`.
 *
 * Exports only the Symbol-token bindings (`SHIPMENT_REPOSITORY_TOKEN`,
 * `SHIPMENT_DISPATCH_SERVICE_TOKEN`) — never `TypeOrmModule.forFeature(...)`
 * or the concrete classes, because consumers inject via the tokens and never
 * see `Repository<ShipmentOrmEntity>` directly. Keeping the ORM type private
 * to the module preserves the hexagonal boundary documented in
 * engineering-standards §"ORM ↔ Domain Mapping".
 *
 * Paczkomat caching (#766): binds `PICKUP_POINT_CACHE_TOKEN` to the
 * Redis-backed `RedisPickupPointCacheAdapter` and `PICKUP_POINT_LOOKUP_SERVICE_TOKEN`
 * to the read-through `PickupPointLookupService`. `CACHE_PORT_TOKEN` is provided
 * by the host-global `CacheModule` (`@openlinker/shared/cache`), so it is not
 * imported here.
 *
 * @module libs/core/src/shipping
 */
import { SalesSpacesModule } from '@openlinker/core/sales-spaces';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IntegrationsModule } from '@openlinker/core/integrations';
import { FulfillmentModule } from '@openlinker/core/fulfillment';
import { MappingsModule } from '@openlinker/core/mappings';
import { ORDER_LABEL_VOIDER_TOKEN, OrdersModule } from '@openlinker/core/orders';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { SyncModule } from '@openlinker/core/sync';
import { InventoryModule } from '@openlinker/core/inventory';

import { ShipmentOrmEntity } from './infrastructure/persistence/entities/shipment.orm-entity';
import { ShipmentRepository } from './infrastructure/persistence/repositories/shipment.repository';
import { ShipmentLineOrmEntity } from './infrastructure/persistence/entities/shipment-line.orm-entity';
import { ShipmentLineEventOrmEntity } from './infrastructure/persistence/entities/shipment-line-event.orm-entity';
import { CourierHandoverOrmEntity } from './infrastructure/persistence/entities/courier-handover.orm-entity';
import { CourierHandoverShipmentOrmEntity } from './infrastructure/persistence/entities/courier-handover-shipment.orm-entity';
import { CourierHandoverProtocolOrmEntity } from './infrastructure/persistence/entities/courier-handover-protocol.orm-entity';
import { CourierHandoverRepository } from './infrastructure/persistence/repositories/courier-handover.repository';
import { CourierHandoverService } from './application/services/courier-handover.service';
import { CourierPickupOrmEntity } from './infrastructure/persistence/entities/courier-pickup.orm-entity';
import { CourierPickupShipmentOrmEntity } from './infrastructure/persistence/entities/courier-pickup-shipment.orm-entity';
import { CourierPickupRepository } from './infrastructure/persistence/repositories/courier-pickup.repository';
import { CourierPickupService } from './application/services/courier-pickup.service';
import { ShipmentLineRepository } from './infrastructure/persistence/repositories/shipment-line.repository';
import { RedisPickupPointCacheAdapter } from './infrastructure/adapters/redis-pickup-point-cache.adapter';
import { RedisPickupPointSearchCacheAdapter } from './infrastructure/adapters/redis-pickup-point-search-cache.adapter';
import { RedisPickupPointQueryStatsAdapter } from './infrastructure/adapters/redis-pickup-point-query-stats.adapter';
import { ShipmentDispatchService } from './application/services/shipment-dispatch.service';
import { ReturnLabelService } from './application/services/return-label.service';
import { BulkShipmentDispatchService } from './application/services/bulk-shipment-dispatch.service';
import { ShipmentQueryService } from './application/services/shipment-query.service';
import { OrderLabelVoiderService } from './application/services/order-label-voider.service';
import { ShipmentCancellationService } from './application/services/shipment-cancellation.service';
import { PickupPointLookupService } from './application/services/pickup-point-lookup.service';
import { PickupPointRefreshService } from './application/services/pickup-point-refresh.service';
import { ShipmentDispatchNotificationService } from './application/services/shipment-dispatch-notification.service';
import { ShipmentStatusSyncService } from './application/services/shipment-status-sync.service';
import { WaybillRelayRetryService } from './application/services/waybill-relay-retry.service';
import { FulfillmentStatusSyncService } from './application/services/fulfillment-status-sync.service';
import { SourceFulfillmentStatusSyncService } from './application/services/source-fulfillment-status-sync.service';
import { ShipmentLabelService } from './application/services/shipment-label.service';
import { OrderFulfillmentProjectionService } from './application/services/order-fulfillment-projection.service';
import { ShipmentLineService } from './application/services/shipment-line.service';
import { ShipmentReservationConsumeService } from './application/services/shipment-reservation-consume.service';
import { FulfillmentWorkDispatchRouterService } from './application/services/fulfillment-work-dispatch-router.service';
import {
  BULK_SHIPMENT_DISPATCH_SERVICE_TOKEN,
  COURIER_HANDOVER_REPOSITORY_TOKEN,
  COURIER_HANDOVER_SERVICE_TOKEN,
  COURIER_PICKUP_REPOSITORY_TOKEN,
  COURIER_PICKUP_SERVICE_TOKEN,
  FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN,
  FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN,
  SOURCE_FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN,
  ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN,
  PICKUP_POINT_CACHE_TOKEN,
  PICKUP_POINT_LOOKUP_SERVICE_TOKEN,
  PICKUP_POINT_SEARCH_CACHE_TOKEN,
  PICKUP_POINT_QUERY_STATS_TOKEN,
  PICKUP_POINT_REFRESH_SERVICE_TOKEN,
  SHIPMENT_CANCELLATION_SERVICE_TOKEN,
  SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN,
  WAYBILL_RELAY_RETRY_SERVICE_TOKEN,
  SHIPMENT_DISPATCH_SERVICE_TOKEN,
  RETURN_LABEL_SERVICE_TOKEN,
  SHIPMENT_LABEL_SERVICE_TOKEN,
  SHIPMENT_LINE_REPOSITORY_TOKEN,
  SHIPMENT_LINE_SERVICE_TOKEN,
  SHIPMENT_QUERY_SERVICE_TOKEN,
  SHIPMENT_REPOSITORY_TOKEN,
  SHIPMENT_RESERVATION_CONSUME_SERVICE_TOKEN,
  SHIPMENT_STATUS_SYNC_SERVICE_TOKEN,
} from './shipping.tokens';

@Module({
  imports: [
    // #2727: BOTH shipment-line entities are registered here. `synchronize`
    // builds the harness schema from the registered set, so an entity left out
    // simply has no table under test while production (which runs migrations)
    // has one.
    TypeOrmModule.forFeature([
      ShipmentOrmEntity,
      ShipmentLineOrmEntity,
      ShipmentLineEventOrmEntity,
      CourierHandoverOrmEntity,
      CourierHandoverShipmentOrmEntity,
      CourierHandoverProtocolOrmEntity,
      CourierPickupOrmEntity,
      CourierPickupShipmentOrmEntity,
    ]),
    // #835 dispatch seam: resolve the processor via the routing model
    // (MappingsModule) and dispatch to the resolved connection's
    // ShippingProviderManager adapter (IntegrationsModule). No cycle — nothing
    // imports ShippingModule except the host app graph.
    IntegrationsModule,
    SalesSpacesModule, // a label is never bought on another sales space's contract (ADR-093)
    MappingsModule,
    // #837 mark-sent orchestration: resolve the order's source + destination
    // capabilities (OrdersModule) and the source's external order id
    // (IdentifierMappingModule). Acyclic — OrdersModule does not import ShippingModule.
    OrdersModule,
    IdentifierMappingModule,
    // #2402 shipment bridge: resolve the FulfillmentWork an observed shipment
    // satisfies, via IFulfillmentWorkQueryService. Acyclic and one-way —
    // FulfillmentModule imports NO sibling context at all (it is a
    // zero-sibling-edge leaf, pinned by barrel-purity.spec.ts), so it can never
    // import ShippingModule back.
    FulfillmentModule,
    // #1917 per-order dispatch serialization: SYNC_LOCK_TOKEN / SyncLockPort.
    // Acyclic — SyncModule depends on events/listings/orders, never on shipping.
    SyncModule,
    // #2347 reservation consume: the shipped-goods half of the advisory ledger.
    // ShipmentReservationConsumeService injects IReservationService to close an
    // order's holds once its shipment has actually shipped.
    //
    // STANDING CONSTRAINT, stated because this edge creates it: `inventory` must
    // never import `shipping`. That holds today only by accident (there is not a
    // single `@openlinker/core/shipping` import under libs/core/src/inventory),
    // and this import is what would turn a future one into a real cycle rather
    // than an unused possibility.
    InventoryModule,
  ],
  providers: [
    ShipmentRepository,
    {
      provide: SHIPMENT_REPOSITORY_TOKEN,
      useExisting: ShipmentRepository,
    },
    ShipmentDispatchService,
    {
      provide: SHIPMENT_DISPATCH_SERVICE_TOKEN,
      useExisting: ShipmentDispatchService,
    },
    // #4624 E5: the buyer's label back to the merchant, outside outbound routing.
    ReturnLabelService,
    {
      provide: RETURN_LABEL_SERVICE_TOKEN,
      useExisting: ReturnLabelService,
    },
    // #964 bulk surface: loops the per-order dispatch seam (synchronous,
    // ADR-019) + resolves the DispatchProtocolReader sub-capability.
    BulkShipmentDispatchService,
    {
      provide: BULK_SHIPMENT_DISPATCH_SERVICE_TOKEN,
      useExisting: BulkShipmentDispatchService,
    },
    // #831 "Przekaż kurierowi": claim, protocol, then the on-handover notice.
    CourierHandoverRepository,
    {
      provide: COURIER_HANDOVER_REPOSITORY_TOKEN,
      useExisting: CourierHandoverRepository,
    },
    CourierHandoverService,
    {
      provide: COURIER_HANDOVER_SERVICE_TOKEN,
      useExisting: CourierHandoverService,
    },
    // #831 "Zamów kuriera".
    CourierPickupRepository,
    {
      provide: COURIER_PICKUP_REPOSITORY_TOKEN,
      useExisting: CourierPickupRepository,
    },
    CourierPickupService,
    {
      provide: COURIER_PICKUP_SERVICE_TOKEN,
      useExisting: CourierPickupService,
    },
    ShipmentQueryService,
    {
      provide: SHIPMENT_QUERY_SERVICE_TOKEN,
      useExisting: ShipmentQueryService,
    },
    ShipmentCancellationService,
    {
      provide: SHIPMENT_CANCELLATION_SERVICE_TOKEN,
      useExisting: ShipmentCancellationService,
    },
    // #3540 (4a): the labels half of the observed-cancel cleanup. Bound to an
    // orders-owned token that `OrderCancellationEffectsService` resolves lazily -
    // it cannot inject it, because this module imports OrdersModule.
    OrderLabelVoiderService,
    {
      provide: ORDER_LABEL_VOIDER_TOKEN,
      useExisting: OrderLabelVoiderService,
    },
    RedisPickupPointCacheAdapter,
    {
      provide: PICKUP_POINT_CACHE_TOKEN,
      useExisting: RedisPickupPointCacheAdapter,
    },
    RedisPickupPointSearchCacheAdapter,
    {
      provide: PICKUP_POINT_SEARCH_CACHE_TOKEN,
      useExisting: RedisPickupPointSearchCacheAdapter,
    },
    RedisPickupPointQueryStatsAdapter,
    {
      provide: PICKUP_POINT_QUERY_STATS_TOKEN,
      useExisting: RedisPickupPointQueryStatsAdapter,
    },
    PickupPointLookupService,
    {
      provide: PICKUP_POINT_LOOKUP_SERVICE_TOKEN,
      useExisting: PickupPointLookupService,
    },
    // #849 background re-warm orchestration — re-runs the top-N most-frequent
    // searches per connection (driven by the worker's pickup-point-refresh handler).
    PickupPointRefreshService,
    {
      provide: PICKUP_POINT_REFRESH_SERVICE_TOKEN,
      useExisting: PickupPointRefreshService,
    },
    ShipmentDispatchNotificationService,
    {
      provide: SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN,
      useExisting: ShipmentDispatchNotificationService,
    },
    ShipmentStatusSyncService,
    {
      provide: SHIPMENT_STATUS_SYNC_SERVICE_TOKEN,
      useExisting: ShipmentStatusSyncService,
    },
    // #4464: the operator's "send the tracking number again" on the order page.
    WaybillRelayRetryService,
    {
      provide: WAYBILL_RELAY_RETRY_SERVICE_TOKEN,
      useExisting: WaybillRelayRetryService,
    },
    // #834 branch-1 (OMP-fulfilled) shipment status read-back. Sole creator
    // + updater of branch-1 Shipment rows (projection-only semantics).
    FulfillmentStatusSyncService,
    {
      provide: FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN,
      useExisting: FulfillmentStatusSyncService,
    },
    // Source-side twin of the branch-1 read-back: records a waybill the order's
    // SOURCE reports when somebody other than OL shipped it there, and relays it
    // to the order's destinations (ADR-012 amendment).
    SourceFulfillmentStatusSyncService,
    {
      provide: SOURCE_FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN,
      useExisting: SourceFulfillmentStatusSyncService,
    },
    // #884 label-document fetch seam: resolves the shipment's provider adapter
    // and narrows the LabelDocumentReader sub-capability. Read-only.
    ShipmentLabelService,
    {
      provide: SHIPMENT_LABEL_SERVICE_TOKEN,
      useExisting: ShipmentLabelService,
    },
    // #2727 line-grain read model: the ONE writer of `shipment_lines` and its
    // append-only act ledger, plus the coverage derivation the rollup reads.
    // Provided BEFORE the projection service that consumes it purely for
    // readability; Nest resolves providers by token, not by order.
    ShipmentLineRepository,
    {
      provide: SHIPMENT_LINE_REPOSITORY_TOKEN,
      useExisting: ShipmentLineRepository,
    },
    ShipmentLineService,
    {
      provide: SHIPMENT_LINE_SERVICE_TOKEN,
      useExisting: ShipmentLineService,
    },
    // #1108 fulfillment-rollup projection: pushes a per-order rollup onto the
    // orders context after any shipment-status mutation (best-effort).
    OrderFulfillmentProjectionService,
    {
      provide: ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN,
      useExisting: OrderFulfillmentProjectionService,
    },
    // #2347 reservation consume sweep: closes an order's held reservations once
    // its shipment shipped, claimed at-most-once via Shipment.reservationConsumedAt.
    ShipmentReservationConsumeService,
    {
      provide: SHIPMENT_RESERVATION_CONSUME_SERVICE_TOKEN,
      useExisting: ShipmentReservationConsumeService,
    },
    // #3506 (G02-4) shipment-first dispatch routing for a fulfilment work,
    // shared by the API's parcel-closure notifier and the worker's relay
    // sweep. Composes the work-grain relay (OrdersModule) and the relay gate
    // (FulfillmentModule) — both already imported above, so no new edge.
    FulfillmentWorkDispatchRouterService,
    {
      provide: FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN,
      useExisting: FulfillmentWorkDispatchRouterService,
    },
  ],
  exports: [
    SHIPMENT_REPOSITORY_TOKEN,
    SHIPMENT_DISPATCH_SERVICE_TOKEN,
    RETURN_LABEL_SERVICE_TOKEN,
    BULK_SHIPMENT_DISPATCH_SERVICE_TOKEN,
    COURIER_HANDOVER_REPOSITORY_TOKEN,
    COURIER_HANDOVER_SERVICE_TOKEN,
    COURIER_PICKUP_REPOSITORY_TOKEN,
    COURIER_PICKUP_SERVICE_TOKEN,
    SHIPMENT_QUERY_SERVICE_TOKEN,
    SHIPMENT_CANCELLATION_SERVICE_TOKEN,
    SHIPMENT_RESERVATION_CONSUME_SERVICE_TOKEN,
    PICKUP_POINT_CACHE_TOKEN,
    PICKUP_POINT_LOOKUP_SERVICE_TOKEN,
    PICKUP_POINT_SEARCH_CACHE_TOKEN,
    PICKUP_POINT_QUERY_STATS_TOKEN,
    PICKUP_POINT_REFRESH_SERVICE_TOKEN,
    SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN,
    SHIPMENT_STATUS_SYNC_SERVICE_TOKEN,
    WAYBILL_RELAY_RETRY_SERVICE_TOKEN,
    FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN,
    SOURCE_FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN,
    SHIPMENT_LABEL_SERVICE_TOKEN,
    FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN,
  ],
})
export class ShippingModule {}
