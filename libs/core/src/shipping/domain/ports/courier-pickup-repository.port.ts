/**
 * Courier Pickup Repository Port (#831)
 *
 * A parcel sits on at most one live pickup: the partial unique index on the
 * join table refuses a second, and a refused or cancelled pickup releases
 * its parcels for a rebook while keeping the history.
 *
 * @module libs/core/src/shipping/domain/ports
 */
import type { CourierPickup } from '../entities/courier-pickup.entity';
import type { CourierPickupStatus, PickupWindow } from '../types/courier-pickup.types';

export interface CreateCourierPickupInput {
  id: string;
  connectionId: string;
  carrier: string | null;
  shipmentIds: readonly string[];
  window: PickupWindow | null;
  /** `YYYY-MM-DD` asked for; null when the carrier picks the day. */
  readyDate: string | null;
  createdByUserId: string | null;
  createdAt: Date;
}

export interface CourierPickupPatch {
  status: CourierPickupStatus;
  window?: PickupWindow | null;
  providerCommandId?: string | null;
  providerPickupId?: string | null;
  carrierPickupReference?: string | null;
  providerCode?: string | null;
  errorMessage?: string | null;
  /** The parcels the carrier named in its refusal; replaces any earlier list. */
  rejectedShipmentIds?: readonly string[];
}

export interface CourierPickupRepositoryPort {
  /** One transaction. Throws `ShipmentAlreadyInPickupException` when a parcel is taken. */
  create(input: CreateCourierPickupInput): Promise<CourierPickup>;
  findById(id: string): Promise<CourierPickup | null>;
  /**
   * Newest first: the pickups made since `since`, plus every pickup still
   * holding a parcel, whenever it was made. A courier booked last evening for
   * today is on today's desk (#831).
   */
  listByConnection(connectionId: string, since: Date): Promise<CourierPickup[]>;
  /**
   * Move a pickup only from one of `from`. `refused` and `cancelled` release
   * its parcels in the same transaction. Returns false when another writer
   * moved it first.
   */
  transition(id: string, from: readonly CourierPickupStatus[], patch: CourierPickupPatch): Promise<boolean>;
  /**
   * The courier came: of every booking holding one of `handedShipmentIds`,
   * release the parcels he did not take, so they can be booked again. The
   * booking itself keeps its status. Returns how many parcels were released.
   */
  releaseLeftBehind(handedShipmentIds: readonly string[]): Promise<number>;
}
