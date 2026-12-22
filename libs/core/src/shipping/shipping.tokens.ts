/**
 * Dependency Injection Tokens (Shipping)
 *
 * Symbol tokens for the shipping context's DI bindings. Per
 * engineering-standards §"Symbol DI Token Re-export Convention" this file
 * contains ONLY Symbol declarations; types / helpers / constants belong
 * in their own files (the sub-barrel uses `export *` here, so non-Symbol
 * exports would widen the public surface unintentionally).
 *
 * @module libs/core/src/shipping
 */

export const SHIPMENT_REPOSITORY_TOKEN = Symbol('ShipmentRepositoryPort');
export const PICKUP_POINT_CACHE_TOKEN = Symbol('PickupPointCachePort');
export const SHIPMENT_DISPATCH_SERVICE_TOKEN = Symbol('IShipmentDispatchService');
export const RETURN_LABEL_SERVICE_TOKEN = Symbol('IReturnLabelService');
export const BULK_SHIPMENT_DISPATCH_SERVICE_TOKEN = Symbol('IBulkShipmentDispatchService');
export const SHIPMENT_QUERY_SERVICE_TOKEN = Symbol('IShipmentQueryService');
export const SHIPMENT_CANCELLATION_SERVICE_TOKEN = Symbol('IShipmentCancellationService');
export const PICKUP_POINT_LOOKUP_SERVICE_TOKEN = Symbol('IPickupPointLookupService');
export const PICKUP_POINT_SEARCH_CACHE_TOKEN = Symbol('PickupPointSearchCachePort');
export const PICKUP_POINT_QUERY_STATS_TOKEN = Symbol('PickupPointQueryStatsPort');
export const PICKUP_POINT_REFRESH_SERVICE_TOKEN = Symbol('IPickupPointRefreshService');
export const SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN = Symbol(
  'IShipmentDispatchNotificationService',
);
export const SHIPMENT_STATUS_SYNC_SERVICE_TOKEN = Symbol('IShipmentStatusSyncService');
export const FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN = Symbol('IFulfillmentStatusSyncService');
export const SOURCE_FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN = Symbol(
  'ISourceFulfillmentStatusSyncService',
);
export const SHIPMENT_LABEL_SERVICE_TOKEN = Symbol('IShipmentLabelService');
export const SHIPMENT_RESERVATION_CONSUME_SERVICE_TOKEN = Symbol(
  'IShipmentReservationConsumeService'
);
export const ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN = Symbol(
  'IOrderFulfillmentProjectionService',
);
export const SHIPMENT_LINE_REPOSITORY_TOKEN = Symbol('ShipmentLineRepositoryPort');
export const SHIPMENT_LINE_SERVICE_TOKEN = Symbol('IShipmentLineService');
export const FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN = Symbol(
  'IFulfillmentWorkDispatchRouterService'
);
export const WAYBILL_RELAY_RETRY_SERVICE_TOKEN = Symbol('IWaybillRelayRetryService');
export const COURIER_HANDOVER_REPOSITORY_TOKEN = Symbol('CourierHandoverRepositoryPort');
export const COURIER_HANDOVER_SERVICE_TOKEN = Symbol('ICourierHandoverService');
export const COURIER_PICKUP_REPOSITORY_TOKEN = Symbol('CourierPickupRepositoryPort');
export const COURIER_PICKUP_SERVICE_TOKEN = Symbol('ICourierPickupService');
