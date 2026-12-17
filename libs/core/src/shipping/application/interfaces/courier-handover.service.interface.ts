/**
 * Courier Handover Service Interface (#831)
 *
 * "Przekaż kurierowi": mark a batch of one carrier account's parcels as
 * handed to the courier, store the protocol the courier signs, and tell the
 * sales channels that wait for the handover.
 *
 * @module libs/core/src/shipping/application/interfaces
 */
import type { Shipment } from '../../domain/entities/shipment.entity';
import type { CourierHandover } from '../../domain/entities/courier-handover.entity';
import type { HandoverParcel, HandoverShipmentResult } from '../../domain/types/courier-handover.types';
import type { ProtocolDocument } from '../../domain/types/label-document.types';

export interface CourierHandoverInput {
  /** The carrier account; one handover never spans two. */
  connectionId: string;
  shipmentIds: string[];
  actorUserId: string | null;
}

export interface CourierHandoverResult {
  /** `null` when no parcel was handed over by this call. */
  handover: CourierHandover | null;
  shipments: HandoverShipmentResult[];
}

/** A handover as the list shows it, with its parcels' waybills and orders. */
export interface ListedCourierHandover {
  handover: CourierHandover;
  /** In `handover.shipmentIds` order; a shipment that no longer exists is left out. */
  parcels: HandoverParcel[];
}

export interface ICourierHandoverService {
  handOver(input: CourierHandoverInput): Promise<CourierHandoverResult>;
  /**
   * The carrier reported that it has the parcel (a locker drop-off, a courier
   * scan): record that as a handover of its own, with no protocol and no
   * notice (the status sync tells the channels). True when this call recorded
   * it; false when the parcel was already handed over or is not on the desk.
   */
  recordCarrierPickup(shipment: Shipment, at: Date): Promise<boolean>;
  /** Newest first, `since` inclusive, `until` exclusive. */
  listHandovers(connectionId: string, since: Date, until?: Date): Promise<ListedCourierHandover[]>;
  /** Throws `CourierHandoverProtocolNotFoundException` when there is none. */
  /** `part` picks one of a split protocol (DHL: one per label day); 0 = the first. */
  getProtocol(handoverId: string, part?: number): Promise<ProtocolDocument>;
  /** The subset of `shipmentIds` already handed over. */
  /** Ask the carrier again for a handover that has no protocol yet. */
  retryProtocol(handoverId: string): Promise<CourierHandover>;
  findHandedOver(shipmentIds: string[]): Promise<string[]>;
}
