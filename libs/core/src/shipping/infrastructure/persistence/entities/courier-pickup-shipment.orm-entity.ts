/**
 * Courier Pickup Shipment ORM Entity (#831)
 *
 * The partial unique index on `shipmentId WHERE active` IS the "one live
 * pickup per parcel" rule. A refused or cancelled pickup sets `active` false,
 * which frees the parcel for a rebook and keeps the history.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('courier_pickup_shipments')
@Index('UQ_courier_pickup_shipments_active_shipment', ['shipmentId'], {
  unique: true,
  where: '"active" = true',
})
export class CourierPickupShipmentOrmEntity {
  @PrimaryColumn({ type: 'text' })
  courierPickupId!: string;

  @PrimaryColumn({ type: 'text' })
  shipmentId!: string;

  @Column({ type: 'boolean', default: true })
  active!: boolean;

  /** The carrier named this parcel when it refused the pickup. */
  @Column({ type: 'boolean', default: false })
  rejected!: boolean;
}
