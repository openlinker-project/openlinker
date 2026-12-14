import type { ShipmentFilters, ShipmentPagination } from './shipments.types';

export const shipmentsQueryKeys = {
  all: ['shipments'] as const,
  list: (filters?: ShipmentFilters, pagination?: ShipmentPagination) =>
    ['shipments', 'list', filters ?? {}, pagination ?? {}] as const,
  summary: (filters?: ShipmentFilters) => ['shipments', 'summary', filters ?? {}] as const,
  courierHandovers: (connectionId: string, since: string) =>
    ['shipments', 'courier-handovers', connectionId, since] as const,
  shippingServices: (connectionId: string) =>
    ['shipments', 'shipping-services', connectionId] as const,
};
