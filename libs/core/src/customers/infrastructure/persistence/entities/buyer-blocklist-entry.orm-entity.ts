/**
 * Buyer Blocklist Entry ORM Entity (#3597)
 *
 * `valueHash` already covers the entry type (and the channel, for a buyer
 * account), so it alone is the uniqueness and the lookup key.
 *
 * @module libs/core/src/customers/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('buyer_blocklist_entries')
@Index('UQ_buyer_blocklist_entries_value_hash', ['valueHash'], { unique: true })
export class BuyerBlocklistEntryOrmEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_buyer_blocklist_entries' })
  id!: string;

  @Column({ type: 'varchar', length: 32 })
  type!: string;

  @Column({ type: 'varchar', length: 64 })
  valueHash!: string;

  /** Never written when `OL_STORE_PII=false`. */
  @Column({ type: 'text', nullable: true })
  value!: string | null;

  @Column({ type: 'uuid', nullable: true })
  connectionId!: string | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'text' })
  addedByUserId!: string;

  @Column({ type: 'text' })
  addedByUsername!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
