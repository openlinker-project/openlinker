/**
 * Mirakl Refund Attempt ORM Entity
 *
 * Table `mirakl_refund_attempts`: one row per refund key (a SHA-256 hash of
 * core's idempotency key) sent through OR28. The primary key is what makes the
 * claim a single conditional insert. `sending` means a call is in progress or
 * died mid-call; `sent` means OR28 answered.
 *
 * @module libs/integrations/mirakl/src/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('mirakl_refund_attempts')
export class MiraklRefundAttemptOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_mirakl_refund_attempts' })
  connectionId!: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 64,
    primaryKeyConstraintName: 'PK_mirakl_refund_attempts',
  })
  keyHash!: string;

  @Column({ type: 'varchar' })
  state!: 'sending' | 'sent';

  @Column({ type: 'varchar', nullable: true })
  providerRefundId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
