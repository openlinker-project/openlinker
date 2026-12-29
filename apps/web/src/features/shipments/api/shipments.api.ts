/**
 * Shipments API Client
 *
 * Thin API module for the shipments feature (#770). Read-only list of
 * shipments across orders + connections, consuming the `GET /shipments`
 * paginated + filtered endpoint (#846 + #770 customer enrichment).
 *
 * @module apps/web/src/features/shipments/api
 */
import type {
  BookCourierPickupInput,
  BulkDispatchResult,
  CancelShipmentResult,
  BulkGenerateLabelsInput,
  CourierHandover,
  CourierHandoverResult,
  CourierPickup,
  CourierPickupAction,
  CourierPickupCapabilities,
  CreateCourierHandoverInput,
  DispatchResult,
  GenerateLabelInput,
  NotifyDispatchedResult,
  PaginatedShipments,
  PickupBatchInput,
  PickupWindowsAnswer,
  ShipmentFilters,
  ShipmentPagination,
  ShipmentSummary,
  ShippingServiceOption,
  ShippingServicesResponse,
} from './shipments.types';

export interface ShipmentsApi {
  /**
   * List shipments with optional filters + pagination.
   *
   * NOTE: the backend enforces `pagination.limit` <= `SHIPMENTS_MAX_LIMIT`
   * (100); higher values return HTTP 400. Page via `offset`.
   */
  list: (filters?: ShipmentFilters, pagination?: ShipmentPagination) => Promise<PaginatedShipments>;

  /** The list's counts for the same filters (#4043). */
  summary: (filters?: ShipmentFilters) => Promise<ShipmentSummary>;

  /** `POST /shipments/generate-label` — kicks off the #835 dispatch seam.
   *  Returns `kind: 'dispatched'` + `shipment` for OL-managed dispatches;
   *  `kind: 'omp_fulfilled'` + no shipment when the routing rule resolves to
   *  the OMP-fulfilled branch (no OL-side label). */
  generateLabel: (input: GenerateLabelInput) => Promise<DispatchResult>;

  /** `POST /shipments/:id/cancel` — voids the label with the carrier.
   *  Covers `generated` and, since #3365, `dispatched`; the latter reports
   *  `cancelledAfterDispatch` because the channel was already told the parcel
   *  shipped and OpenLinker sends nothing to withdraw that. */
  cancel: (id: string) => Promise<CancelShipmentResult>;

  /** `POST /shipments/:id/notify-dispatched` (#769) — fires the #837 source
   *  notify + destination OMP projection. Idempotent: re-firing on an
   *  already-dispatched shipment returns `outcome: 'skipped-not-generated'`. */
  notifyDispatched: (id: string) => Promise<NotifyDispatchedResult>;

  /** `GET /shipments/:id/label` (#884) — fetch the label document bytes as a
   *  Blob. Content type is provider-dependent (PDF / ZPL / PNG); the browser
   *  filename comes from the server's `Content-Disposition` header. */
  downloadLabel: (id: string) => Promise<Blob>;

  /** `POST /shipments/bulk/generate-labels` (#1109) — batch-dispatch up to 25
   *  orders for ONE source connection. Returns 200 with a per-order result for
   *  every item even on partial failure (`kind: dispatched | omp_fulfilled |
   *  failed`). The UI fans out one call per source group. */
  bulkGenerateLabels: (input: BulkGenerateLabelsInput) => Promise<BulkDispatchResult>;

  /** `POST /shipments/bulk/protocol` (#1109) — carrier handover protocol for a
   *  set of dispatched shipments as a Blob. The BE rejects mixed-carrier batches,
   *  so the caller passes shipment ids grouped by a single carrier connection. */
  downloadProtocol: (shipmentIds: string[]) => Promise<Blob>;

  /** `GET /connections/:connectionId/shipping-services` (#4497) - the broker
   *  service catalog a routing rule picks from. 422 (`SHIPPING_SERVICE_CATALOG_UNSUPPORTED`)
   *  for a connection whose carrier has no catalog. */
  listShippingServices: (connectionId: string) => Promise<ShippingServiceOption[]>;

  /** `POST /courier-handovers` (#831) - hand one carrier account's parcels to
   *  the courier. 502 `SHIPPING_PROVIDER_REJECTED` when the carrier refused the
   *  protocol; nothing was handed over then. */
  handOver: (input: CreateCourierHandoverInput) => Promise<CourierHandoverResult>;

  /** `GET /courier-handovers` (#831) - a carrier account's handovers since
   *  `since` (server default: the last 24 hours), newest first. */
  listHandovers: (connectionId: string, since?: string, until?: string) => Promise<CourierHandover[]>;

  /** `GET /courier-handovers/:id/protocol` (#831) - the stored protocol bytes. */
  /** `part` picks one of a split protocol (DHL: one per label day); 0 = the first. */
  downloadHandoverProtocol: (handoverId: string, part?: number) => Promise<Blob>;
  /** `POST /courier-handovers/:id/protocol/retry` (#831) - ask the carrier again for a missing protocol. */
  retryHandoverProtocol: (handoverId: string) => Promise<CourierHandover>;

  /** `GET /courier-pickups/capabilities` (#831) - what the connection's carrier allows. */
  pickupCapabilities: (
    connectionId: string,
    carrier: string | null
  ) => Promise<CourierPickupCapabilities>;

  /** `POST /courier-pickups/windows` (#831) - slots the carrier proposes for these
   *  parcels; empty when the carrier picks the time itself. */
  listPickupWindows: (input: PickupBatchInput) => Promise<PickupWindowsAnswer>;

  /** `POST /courier-pickups` (#831) - book a courier. A carrier refusal is a 200
   *  with status `refused`; no carrier answer is status `failed`. */
  bookPickup: (input: BookCourierPickupInput) => Promise<CourierPickup>;

  /** `GET /courier-pickups` (#831) - a connection's pickups since `since`, newest first. */
  listPickups: (connectionId: string, since?: string) => Promise<CourierPickup[]>;

  /** `POST /courier-pickups/:id/{refresh|retry|cancel}` (#831). */
  pickupAction: (pickupId: string, action: CourierPickupAction) => Promise<CourierPickup>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

interface ApiBlobRequest {
  (path: string, init?: RequestInit): Promise<Blob>;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function buildQuery(filters?: ShipmentFilters, pagination?: ShipmentPagination): string {
  const params = new URLSearchParams();
  if (filters?.orderId) params.set('orderId', filters.orderId);
  if (filters?.status) params.set('status', filters.status);
  if (filters?.connectionId) params.set('connectionId', filters.connectionId);
  if (filters?.shippingMethod) params.set('shippingMethod', filters.shippingMethod);
  if (filters?.hasTracking !== undefined) params.set('hasTracking', String(filters.hasTracking));
  // #2073. Only ever sent as `true` — see the field's note in shipments.types.ts.
  if (filters?.waybillRelayStuck === true) params.set('waybillRelayStuck', 'true');
  if (filters?.hasProviderShipmentId !== undefined)
    params.set('hasProviderShipmentId', String(filters.hasProviderShipmentId));
  if (filters?.awaitingHandover === true) params.set('awaitingHandover', 'true');
  if (filters?.createdFrom) params.set('createdFrom', filters.createdFrom);
  if (filters?.createdTo) params.set('createdTo', filters.createdTo);
  if (pagination?.limit !== undefined) params.set('limit', String(pagination.limit));
  if (pagination?.offset !== undefined) params.set('offset', String(pagination.offset));
  const qs = params.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

export function createShipmentsApi(
  request: ApiRequest,
  requestBlob: ApiBlobRequest,
): ShipmentsApi {
  return {
    list(filters, pagination): Promise<PaginatedShipments> {
      return request<PaginatedShipments>(`/shipments${buildQuery(filters, pagination)}`);
    },
    summary(filters): Promise<ShipmentSummary> {
      return request<ShipmentSummary>(`/shipments/summary${buildQuery(filters)}`);
    },
    generateLabel(input): Promise<DispatchResult> {
      return request<DispatchResult>('/shipments/generate-label', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      });
    },
    cancel(id): Promise<CancelShipmentResult> {
      return request<CancelShipmentResult>(`/shipments/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        headers: JSON_HEADERS,
      });
    },
    notifyDispatched(id): Promise<NotifyDispatchedResult> {
      return request<NotifyDispatchedResult>(
        `/shipments/${encodeURIComponent(id)}/notify-dispatched`,
        {
          method: 'POST',
          headers: JSON_HEADERS,
        },
      );
    },
    downloadLabel(id): Promise<Blob> {
      return requestBlob(`/shipments/${encodeURIComponent(id)}/label`);
    },
    async listShippingServices(connectionId): Promise<ShippingServiceOption[]> {
      const body = await request<ShippingServicesResponse>(
        `/connections/${encodeURIComponent(connectionId)}/shipping-services`,
      );
      return body.services;
    },
    bulkGenerateLabels(input): Promise<BulkDispatchResult> {
      return request<BulkDispatchResult>('/shipments/bulk/generate-labels', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      });
    },
    downloadProtocol(shipmentIds): Promise<Blob> {
      return requestBlob('/shipments/bulk/protocol', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ shipmentIds }),
      });
    },
    handOver(input): Promise<CourierHandoverResult> {
      return request<CourierHandoverResult>('/courier-handovers', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      });
    },
    listHandovers(connectionId, since, until): Promise<CourierHandover[]> {
      const params = new URLSearchParams({ connectionId });
      if (since) params.set('since', since);
      if (until) params.set('until', until);
      return request<CourierHandover[]>(`/courier-handovers?${params.toString()}`);
    },
    downloadHandoverProtocol(handoverId, part = 0): Promise<Blob> {
      const query = part > 0 ? `?part=${part}` : '';
      return requestBlob(`/courier-handovers/${encodeURIComponent(handoverId)}/protocol${query}`);
    },
    retryHandoverProtocol(handoverId): Promise<CourierHandover> {
      return request<CourierHandover>(
        `/courier-handovers/${encodeURIComponent(handoverId)}/protocol/retry`,
        { method: 'POST' },
      );
    },
    pickupCapabilities(connectionId, carrier): Promise<CourierPickupCapabilities> {
      const params = new URLSearchParams({ connectionId });
      if (carrier) params.set('carrier', carrier);
      return request<CourierPickupCapabilities>(`/courier-pickups/capabilities?${params.toString()}`);
    },
    listPickupWindows(input): Promise<PickupWindowsAnswer> {
      return request<PickupWindowsAnswer>('/courier-pickups/windows', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      });
    },
    bookPickup(input): Promise<CourierPickup> {
      return request<CourierPickup>('/courier-pickups', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      });
    },
    listPickups(connectionId, since): Promise<CourierPickup[]> {
      const params = new URLSearchParams({ connectionId });
      if (since) params.set('since', since);
      return request<CourierPickup[]>(`/courier-pickups?${params.toString()}`);
    },
    pickupAction(pickupId, action): Promise<CourierPickup> {
      return request<CourierPickup>(`/courier-pickups/${encodeURIComponent(pickupId)}/${action}`, {
        method: 'POST',
        headers: JSON_HEADERS,
      });
    },
  };
}
