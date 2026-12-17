/**
 * Courier Pickup Domain Entity (#831)
 *
 * One booked (or attempted) courier visit for a batch of one carrier
 * account's parcels. Anemic and readonly; every change is a narrow,
 * status-guarded repository write, because the status poll and an
 * operator's click are two writers.
 *
 * @module libs/core/src/shipping/domain/entities
 */
import type { CourierPickupStatus, PickupWindow } from '../types/courier-pickup.types';

export class CourierPickup {
  constructor(
    public readonly id: string,
    public readonly connectionId: string,
    /** The common carrier of the parcels, or null when not yet known. */
    public readonly carrier: string | null,
    public readonly status: CourierPickupStatus,
    public readonly shipmentIds: readonly string[],
    public readonly window: PickupWindow | null,
    public readonly providerCommandId: string | null,
    public readonly providerPickupId: string | null,
    public readonly carrierPickupReference: string | null,
    public readonly providerCode: string | null,
    public readonly errorMessage: string | null,
    public readonly createdByUserId: string | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date,
    /**
     * The day asked for when no window was chosen (a carrier that takes the
     * day alone, like InPost on Allegro); kept so a retry asks for the same day.
     */
    public readonly readyDate: string | null = null,
    /** The parcels the carrier named when it refused; empty when it named none. */
    public readonly rejectedShipmentIds: readonly string[] = [],
    /**
     * The parcels this booking still holds. Fewer than `shipmentIds` once some
     * were released: left behind at a handover, or refused by the carrier.
     */
    public readonly activeShipmentIds: readonly string[] = shipmentIds,
  ) {}
}
