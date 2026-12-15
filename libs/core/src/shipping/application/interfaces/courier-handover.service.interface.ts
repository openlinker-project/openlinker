/**
 * Courier Handover Service Interface (#831)
 *
 * "Przekaż kurierowi": mark a batch of one carrier account's parcels as
 * handed to the courier, store the protocol the courier signs, and tell the
 * sales channels that wait for the handover.
 *
 * @module libs/core/src/shipping/application/interfaces
 */
import type { CourierHandover } from '../../domain/entities/courier-handover.entity';
import type { HandoverParcel, HandoverShipmentResult } from '../../domain/types/courier-handover.types';
import type { LabelDocument } from '../../domain/types/label-document.types';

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
  /** Newest first, `since` inclusive, `until` exclusive. */
  listHandovers(connectionId: string, since: Date, until?: Date): Promise<ListedCourierHandover[]>;
  /** Throws `CourierHandoverProtocolNotFoundException` when there is none. */
  getProtocol(handoverId: string): Promise<LabelDocument>;
  /** The subset of `shipmentIds` already handed over. */
  /** Ask the carrier again for a handover that has no protocol yet. */
  retryProtocol(handoverId: string): Promise<CourierHandover>;
  findHandedOver(shipmentIds: string[]): Promise<string[]>;
}
