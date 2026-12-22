/**
 * Return label (#4624 E5): a carrier label the BUYER uses to send goods back.
 *
 * @module libs/core/src/shipping/application/interfaces
 */
import type { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentParcel } from '../../domain/types/shipment-parcel.types';
import type { ShipmentRecipient } from '../../domain/types/shipment-recipient.types';

export interface IssueReturnLabelInput {
  orderId: string;
  /** The carrier connection that sells the label. */
  connectionId: string;
  /** The buyer, who sends the parcel back. */
  buyer: ShipmentRecipient;
  /** Where the parcel arrives: the merchant's pickup point (locker) id. */
  receivingPointId: string;
  parcel: ShipmentParcel;
}

export interface IReturnLabelService {
  /**
   * Buy a return label, or hand back the live one: an order carries at most
   * one active return label per carrier connection, so a retry never buys a
   * second.
   */
  issue(input: IssueReturnLabelInput): Promise<Shipment>;
}
