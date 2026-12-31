/**
 * InPost Von Halsky Stock Write ORM Entity
 *
 * Table `inpost_vonhalsky_stock_writes`: the newest quantity that OpenLinker
 * wrote to each offer, and what InPost showed after it.
 *
 * One row per (connection, offer). The unique index lets a newer write replace
 * the older one in a single statement, so the table does not grow with the
 * number of writes.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

// A value import: the column type feeds the decorator metadata.
import { VonHalskyStockWriteStatus } from '../../../domain/types/vonhalsky-stock-write.types';

@Entity('inpost_vonhalsky_stock_writes')
@Index('UQ_inpost_vonhalsky_stock_writes_offer', ['connectionId', 'offerId'], { unique: true })
@Index('IDX_inpost_vonhalsky_stock_writes_pending', ['connectionId', 'updatedAt'], {
  where: `"status" = 'pending'`,
})
export class VonHalskyStockWriteOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid')
  connectionId!: string;

  @Column({ type: 'varchar' })
  offerId!: string;

  @Column({ type: 'integer' })
  quantity!: number;

  @Column({ type: 'integer', nullable: true })
  quantityBefore!: number | null;

  @Column({ type: 'varchar' })
  status!: VonHalskyStockWriteStatus;

  @Column({ type: 'integer', default: 1 })
  version!: number;

  @Column({ type: 'varchar', nullable: true })
  commandId!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @Column({ type: 'integer', nullable: true })
  quantityRead!: number | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
