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
import type { PickupWindow } from '../../domain/types/courier-pickup.types';

export interface PickupCapabilities {
  canBook: boolean;
  /** True when the operator picks from carrier windows; false = the carrier picks the time. */
  proposesWindows: boolean;
  canCancel: boolean;
}

export interface PickupBatchInput {
  connectionId: string;
  shipmentIds: string[];
  /** `YYYY-MM-DD`; null = the carrier's earliest day. */
  readyDate: string | null;
}

export interface BookCourierPickupInput extends PickupBatchInput {
  window: PickupWindow | null;
  actorUserId: string | null;
}

export interface ICourierPickupService {
  describeCapabilities(connectionId: string): Promise<PickupCapabilities>;
  listWindows(input: PickupBatchInput): Promise<PickupWindow[]>;
  /**
   * A carrier's "no" comes back as a `refused` pickup and an unanswered call as
   * a `failed` one; only a credentials problem or an unexpected error throws.
   */
  book(input: BookCourierPickupInput): Promise<CourierPickup>;
  /** Re-ask the carrier about a `requested` pickup; any other status is returned as is. */
  refreshStatus(pickupId: string): Promise<CourierPickup>;
  /** Send a `failed` booking again under the same reference. */
  retry(pickupId: string): Promise<CourierPickup>;
  /**
   * Call the visit off. A `failed` one (the carrier never answered) is only
   * abandoned locally, which frees its parcels.
   */
  cancel(pickupId: string): Promise<CourierPickup>;
  listPickups(connectionId: string, since: Date): Promise<CourierPickup[]>;
  /** One rung of the worker's status ladder: re-read, then schedule the next rung while still `requested`. */
  pollStatus(pickupId: string, attempt: number): Promise<CourierPickup>;
}
