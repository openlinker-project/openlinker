/**
 * Courier Handover Protocol ORM Entity (#831)
 *
 * One stored protocol of a handover. Most carriers give one; DHL gives one per
 * label day, so a handover of parcels labelled on two days has two parts.
 * Stored, not re-rendered: the courier signs one specific paper. `handoverId`
 * carries `courier_handovers(id) ON DELETE CASCADE`, declared in the migration.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/entities
 */
import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('courier_handover_protocols')
export class CourierHandoverProtocolOrmEntity {
  @PrimaryColumn({ type: 'text' })
  handoverId!: string;

  /** 0-based, in the order the carrier's parts were produced. */
  @PrimaryColumn({ type: 'int' })
  part!: number;

  /** What tells the parts apart, e.g. DHL's label day `2026-12-08`; null for a single protocol. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  label!: string | null;

  @Column({ type: 'text' })
  contentType!: string;

  @Column({ type: 'bytea' })
  body!: Buffer;
}
