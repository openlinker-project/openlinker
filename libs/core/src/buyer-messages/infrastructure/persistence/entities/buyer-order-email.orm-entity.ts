/**
 * Buyer Order Email ORM Entity (#4735)
 *
 * One row per email the seller wrote to the buyer of an order. The primary key
 * is the client's request id, which is what makes a repeated request the same
 * email. `recipient`, `subject` and `text` are PII: NULL when
 * `OL_STORE_PII=false`, and cleared by the buyer data retention passes in
 * `OrderRecordRepository`, by table name.
 *
 * No FK: `internalOrderId` is a reference by value, like
 * `document_email_deliveries`. No PG enum or CHECK on `status`, because the
 * integration harness builds its schema by `synchronize`.
 *
 * @module libs/core/src/buyer-messages/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('buyer_order_emails')
@Index('IDX_buyer_order_emails_order_created', ['internalOrderId', 'createdAt'])
export class BuyerOrderEmailOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_buyer_order_emails' })
  id!: string;

  @Column({ type: 'text' })
  internalOrderId!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text' })
  mailboxId!: string;

  @Column({ type: 'varchar', length: 16 })
  status!: string;

  @Column({ type: 'text', nullable: true })
  recipient!: string | null;

  @Column({ type: 'text', nullable: true })
  subject!: string | null;

  @Column({ type: 'text', nullable: true })
  text!: string | null;

  @Column({ type: 'text' })
  sentByUserId!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
