/**
 * Courier Handover Shipment ORM Entity (#831)
 *
 * The primary key on `shipmentId` IS the at-most-once rule. `handoverId`
 * carries `courier_handovers(id) ON DELETE CASCADE`, declared in the migration
 * only (a claim is a part of its handover). No FK to `shipments`: a reference
 * by value, like `fulfillmentWorkId`.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('courier_handover_shipments')
@Index('IDX_courier_handover_shipments_handover', ['handoverId'])
export class CourierHandoverShipmentOrmEntity {
  @PrimaryColumn({ type: 'text' })
  shipmentId!: string;

  @Column({ type: 'text' })
  handoverId!: string;
}
