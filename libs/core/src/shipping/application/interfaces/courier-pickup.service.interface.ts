/**
 * Courier Pickup Service Interface (#831)
 *
 * "Zamów kuriera": book one courier visit for a batch of one carrier
 * account's parcels, follow the booking until the carrier answers, cancel
 * it where the carrier allows.
 *
 * @module libs/core/src/shipping/application/interfaces
 */
import type { CourierPickup } from '../../domain/entities/courier-pickup.entity';
import type {
  PickupAddress,
  PickupWindow,
  PickupWindowsAnswer,
} from '../../domain/types/courier-pickup.types';

export interface PickupCapabilities {
  canBook: boolean;
  /** True when the operator picks from carrier windows; false = the carrier picks the time. */
  proposesWindows: boolean;
  canCancel: boolean;
  /** False when only a booking still waiting at the carrier can be called off. */
  canCancelConfirmed: boolean;
  /** Whether the handover will bring a protocol for this carrier's parcels; `null` = not known before it. */
  issuesProtocol: boolean | null;
  /** Shipping methods whose parcels the seller drops off: no courier booking, no protocol. */
  dropOffMethods: string[];
  /** Where the courier comes, from the connection's settings; null when not known. */
  pickupAddress: PickupAddress | null;
  /** Whether a phone for the courier reaches the carrier. */
  acceptsPhone: boolean;
  /** Whether a note for the courier reaches the carrier. */
  acceptsNote: boolean;
  /**
   * Whether a booking with no carrier answer can be sent again: the carrier
   * dedupes on the OpenLinker reference. False: the operator checks the carrier first.
   */
  canRetryBooking: boolean;
}

export interface PickupBatchInput {
  connectionId: string;
  shipmentIds: string[];
  /** `YYYY-MM-DD`; null = the carrier's earliest day. */
  readyDate: string | null;
}

export interface BookCourierPickupInput extends PickupBatchInput {
  window: PickupWindow | null;
  /** For the courier; sent only to a carrier that takes it. */
  contactPhone?: string | null;
  note?: string | null;
  actorUserId: string | null;
}

export interface ICourierPickupService {
  describeCapabilities(connectionId: string, carrier?: string | null): Promise<PickupCapabilities>;
  listWindows(input: PickupBatchInput): Promise<PickupWindowsAnswer>;
  /**
   * A carrier's "no" comes back as a `refused` pickup and an unanswered call as
   * a `failed` one; only a credentials problem or an unexpected error throws.
   */
  book(input: BookCourierPickupInput): Promise<CourierPickup>;
  /** Re-ask the carrier about a `requested` pickup; any other status is returned as is. */
  refreshStatus(pickupId: string): Promise<CourierPickup>;
  /**
   * Send a `failed` (or stuck `draft`) booking again under the same reference.
   * Throws `PickupRetryNotSafeException` when the adapter does not declare
   * `bookingIsIdempotent`: the first call may have booked a courier already.
   */
  retry(pickupId: string): Promise<CourierPickup>;
  /**
   * Call the visit off. A `failed` one (the carrier never answered) is only
   * abandoned locally, which frees its parcels.
   */
  cancel(pickupId: string): Promise<CourierPickup>;
  /** The courier never came: frees the parcels of a confirmed (or never answered) booking for a new one. */
  markMissed(pickupId: string): Promise<CourierPickup>;
  listPickups(connectionId: string, since: Date): Promise<CourierPickup[]>;
  /** One rung of the worker's status ladder: re-read, then schedule the next rung while still `requested`. */
  pollStatus(pickupId: string, attempt: number): Promise<CourierPickup>;
}
