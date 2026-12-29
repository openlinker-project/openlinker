/**
 * Courier Pickup ORM Entity (#831)
 *
 * Named `courier_pickups`, not `pickups`, so it cannot be confused with
 * pickup POINTS (parcel lockers). No FKs: references by value.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

import { CourierPickupStatus } from '../../../domain/types/courier-pickup.types';

@Entity('courier_pickups')
@Index('IDX_courier_pickups_connection_created', ['connectionId', 'createdAt'])
@Index('IDX_courier_pickups_status', ['status'])
export class CourierPickupOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text', nullable: true })
  carrier!: string | null;

  @Column({ type: 'text' })
  status!: CourierPickupStatus;

  @Column({ type: 'text', nullable: true })
  windowDate!: string | null;

  @Column({ type: 'text', nullable: true })
  windowFrom!: string | null;

  @Column({ type: 'text', nullable: true })
  windowTo!: string | null;

  @Column({ type: 'text', nullable: true })
  readyDate!: string | null;

  @Column({ type: 'text', nullable: true })
  providerCommandId!: string | null;

  @Column({ type: 'text', nullable: true })
  providerPickupId!: string | null;

  @Column({ type: 'text', nullable: true })
  carrierPickupReference!: string | null;

  @Column({ type: 'text', nullable: true })
  providerCode!: string | null;

  @Column({ type: 'text', nullable: true })
  errorMessage!: string | null;

  @Column({ type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  @Column({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz' })
  updatedAt!: Date;
}
