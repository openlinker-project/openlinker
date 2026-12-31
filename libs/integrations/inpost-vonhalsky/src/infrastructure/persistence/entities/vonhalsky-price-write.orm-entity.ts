/**
 * InPost Von Halsky Price Write ORM Entity (#4764)
 *
 * Table `inpost_vonhalsky_price_writes`: the newest price that OpenLinker wrote
 * to each offer, and what InPost showed after it. Amounts are in grosze.
 *
 * One row per (connection, offer). The unique index lets a newer write replace
 * the older one in a single statement, so the table does not grow with the
 * number of writes.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

// A value import: the column type feeds the decorator metadata.
import { VonHalskyPriceWriteStatus } from '../../../domain/types/vonhalsky-price-write.types';

@Entity('inpost_vonhalsky_price_writes')
@Index('UQ_inpost_vonhalsky_price_writes_offer', ['connectionId', 'offerId'], { unique: true })
@Index('IDX_inpost_vonhalsky_price_writes_pending', ['connectionId', 'updatedAt'], {
  where: `"status" = 'pending'`,
})
export class VonHalskyPriceWriteOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid')
  connectionId!: string;

  @Column({ type: 'varchar' })
  offerId!: string;

  @Column({ type: 'integer' })
  amountMinor!: number;

  @Column({ type: 'integer', nullable: true })
  amountBeforeMinor!: number | null;

  @Column({ type: 'varchar' })
  status!: VonHalskyPriceWriteStatus;

  @Column({ type: 'integer', default: 1 })
  version!: number;

  @Column({ type: 'varchar', nullable: true })
  commandId!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @Column({ type: 'integer', nullable: true })
  amountReadMinor!: number | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
