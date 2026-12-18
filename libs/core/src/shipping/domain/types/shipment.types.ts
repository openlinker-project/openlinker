/**
 * Shipment Input Types
 *
 * Repository write contracts decoupled from the `Shipment` entity's
 * readonly shape. Mirrors the `CreateBulkListingBatchInput` /
 * `OfferCreationRecord` discipline — entity-shape changes (added fields,
 * derived behavior) don't silently affect repository callers.
 *
 * **Two creation modes** on `CreateShipmentInput`:
 *
 * - **Draft mode (default)**: omit `initialStatus`. The repository writes
 *   the row at `'draft'`. The dispatch path (`ShipmentDispatchService`,
 *   #835) uses this so a `generateLabel` failure leaves an observable
 *   `failed` row in `/shipments`. Branches 2/3 follow this path.
 * - **Atomic-terminal mode (#834)**: pass `initialStatus` (typically a
 *   non-draft value) + the matching terminal-timestamp field +
 *   optionally `trackingNumber`. The branch-1 projection path
 *   (`FulfillmentStatusSyncService`) uses this so the row is born at its
 *   correct status — no transient draft state to trip the partial-unique
 *   `(orderId, connectionId) WHERE providerShipmentId IS NULL` index, no
 *   `draft → terminal` two-write cycle.
 *
 * @module libs/core/src/shipping/domain/types
 */

import type { ShipmentCod } from './shipment-cod.types';
import type { ShipmentParcel } from './shipment-parcel.types';
import type { ShipmentDirection } from './shipment-direction.types';
import type { ShipmentLabelReason } from './shipment-label-reason.types';
import type { ShipmentStatus } from './shipment-status.types';
import type { ShippingMethod } from './shipping-method.types';
import type { DeliveryIntent } from './delivery-intent.types';

export interface CreateShipmentInput {
  /**
   * The `FulfillmentWork` this shipment satisfies (#2402). Optional, so every
   * pre-#2402 caller is byte-identical; omitted means the shipment satisfies no
   * work, which is the ordinary case for an unrouted order.
   *
   * Assigned at most once. There is deliberately no counterpart on
   * `UpdateShipmentInput`, so the ordinary patch path cannot rewrite a row's
   * provenance — but the column IS writable after creation, by
   * `claimFulfillmentWorkLink`, whose `WHERE ... IS NULL` guard is what
   * actually makes at-most-once hold.
   */
  fulfillmentWorkId?: string;

  /** Internal order id (`ol_order_*`). */
  orderId: string;
  /** Shipping-provider connection that will issue the label, or the OMP
   * connection for branch-1 projection rows. */
  connectionId: string;
  /**
   * Which way the goods travel (#2373, ADR-060). Defaults to `'outbound'` in
   * the repository's entity builder — the ONE application-side default, and
   * the reason the DB column carries none. Omitting it therefore preserves
   * every pre-#2373 caller byte for byte; a return label states `'return'`.
   */
  direction?: ShipmentDirection;
  /** Which shipping shape this attempt produces (the carrier-specific method
   * the seam resolved from `deliveryIntent`). */
  shippingMethod: ShippingMethod;
  /** Carrier-neutral delivery intent this dispatch was requested with (#979,
   * ADR-020). `null`/omitted for branch-1/omp projection rows. */
  deliveryIntent?: DeliveryIntent | null;
  /** Pickup-point id — required for point-delivery methods (`'paczkomat'`
   * locker, `'pickup'` parcel-shop/PUDO #963); absent for `'kurier'`. */
  paczkomatId?: string;
  /** The parcel the label is bought with (#4336). */
  parcel?: ShipmentParcel | null;
  /** Cash on delivery the label is bought with (#4337). */
  cod?: ShipmentCod | null;
  /** Source-side delivery-method id (`OrderShipping.methodId`) this shipment
   * was routed from. Persisted for audit/forensics (which marketplace method
   * produced the shipment) — distinct from the resolved provider
   * `deliveryMethodId` the adapter sends. */
  sourceDeliveryMethodId?: string;
  /** Atomic-terminal mode (#834). Defaults to `'draft'` (the dispatch
   * path's existing behaviour). Branch-1 projection sets this to the
   * snapshot's status at create-time so the row is born correct. */
  initialStatus?: ShipmentStatus;
  /** Atomic-terminal mode (#834). Backfill the row's tracking number at
   * create-time. */
  trackingNumber?: string;
  /** Atomic-terminal mode (#834). Set when `initialStatus === 'dispatched'`. */
  dispatchedAt?: Date;
  /** Atomic-terminal mode (#834). Set when `initialStatus === 'delivered'`. */
  deliveredAt?: Date;
  /** Atomic-terminal mode (#834). Set when `initialStatus === 'cancelled'`. */
  cancelledAt?: Date;
  /** Why this label was added after the order's first one (#4467). Omitted
   * for an ordinary label. */
  labelReason?: ShipmentLabelReason;
  /** The shipment a `replacement` takes over from (#4467). */
  replacesShipmentId?: string;
}

/**
 * Partial-update patch. Every field is optional — only the fields present
 * on the patch are written. Pass an explicit `null` for `errorMessage` /
 * `failedAt` to clear a previously-recorded failure (e.g. when a failed
 * branch-1 attempt is reset back to `draft` for re-dispatch, #<retry-reuse>).
 *
 * The dispatch-shape fields (`shippingMethod` / `deliveryIntent` /
 * `paczkomatId` / `sourceDeliveryMethodId`) are writable so a re-dispatch can
 * reuse the existing branch-1 row instead of inserting a duplicate (which the
 * partial-unique `UQ_shipments_branch_one_per_order_conn` index forbids) while
 * still reflecting the current attempt's parameters.
 */
export interface UpdateShipmentInput {
  status?: ShipmentStatus;
  shippingMethod?: ShippingMethod;
  deliveryIntent?: DeliveryIntent | null;
  paczkomatId?: string | null;
  sourceDeliveryMethodId?: string | null;
  providerShipmentId?: string;
  trackingNumber?: string;
  /**
   * Carrier-of-record (#769). Backfilled by `ShipmentStatusSyncService` from
   * `TrackingSnapshot.carrier` once the underlying carrier resolves
   * (asynchronously for Allegro Delivery; synchronously `'inpost'` for InPost
   * own-contract). Once-written-never-overwritten — the service skips the
   * write when `Shipment.carrier !== null`.
   */
  carrier?: string;
  labelPdfRef?: string;
  dispatchedAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  failedAt?: Date | null;
  /** The parcel a re-dispatch buys the label with (#4336). */
  parcel?: ShipmentParcel | null;
  /** The carrier service the label was bought for (#4337); `null` when none reported. */
  serviceCode?: string | null;
  /** Cash on delivery the label was bought with (#4337); `null` clears it. */
  cod?: ShipmentCod | null;
  /** A void the carrier did not confirm (#4334); `null` clears it. */
  voidInDoubtAt?: Date | null;
  errorMessage?: string | null;
  /**
   * Structured rejection-code discriminator (#1918) — the
   * `ShippingProviderRejectionException.providerCode` that produced this
   * `errorMessage`. Pass explicit `null` to clear a previously-recorded code
   * (mirrors the `errorMessage`/`failedAt` reset-on-retry convention above).
   */
  providerCode?: string | null;
  /** #4467: a retry of an additional label reuses a prior waybill-less row,
   * which must then carry THIS attempt's reason and link. `null` clears. */
  labelReason?: ShipmentLabelReason | null;
  replacesShipmentId?: string | null;
  /** #4467: a replacement took over from this label without the carrier
   * cancelling it. */
  supersededAt?: Date | null;
  /**
   * The carrier's per-field rejection reasons (#4462) that came with
   * `errorMessage`. Pass explicit `null` to clear them on retry.
   */
  providerFieldErrors?: Record<string, string[]> | null;
}
