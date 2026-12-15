import type { ShipmentFilters, ShipmentPagination } from './shipments.types';

export const shipmentsQueryKeys = {
  all: ['shipments'] as const,
  list: (filters?: ShipmentFilters, pagination?: ShipmentPagination) =>
    ['shipments', 'list', filters ?? {}, pagination ?? {}] as const,
  summary: (filters?: ShipmentFilters) => ['shipments', 'summary', filters ?? {}] as const,
  courierHandovers: (connectionId: string, since: string, until?: string) =>
    ['shipments', 'courier-handovers', connectionId, since, until ?? null] as const,
  courierPickups: (connectionId: string, since: string) =>
    ['shipments', 'courier-pickups', connectionId, since] as const,
  courierPickupCapabilities: (connectionId: string, carrier: string | null) =>
    ['shipments', 'courier-pickup-capabilities', connectionId, carrier] as const,
  courierPickupWindows: (connectionId: string, shipmentIds: readonly string[], readyDate: string) =>
    ['shipments', 'courier-pickup-windows', connectionId, [...shipmentIds], readyDate] as const,
  shippingServices: (connectionId: string) =>
    ['shipments', 'shipping-services', connectionId] as const,
};
