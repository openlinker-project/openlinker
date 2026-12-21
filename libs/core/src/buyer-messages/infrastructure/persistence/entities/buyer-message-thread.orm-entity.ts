/**
 * Buyer Message Thread ORM Entity (#3608)
 *
 * Thread METADATA only. Bodies are fetched from the channel when a thread is
 * opened (D23). `buyerLabel` and `lastMessagePreview` are PII and are written
 * as NULL when `OL_STORE_PII=false`.
 *
 * No FK to `connections` or `order_records`: an indexed reference by value, the
 * `returns` / `refund_records` precedent. Index names match the migration,
 * because the integration harness builds its schema by `synchronize`.
 *
 * @module libs/core/src/buyer-messages/infrastructure/persistence/entities
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('buyer_message_threads')
@Index('UQ_buyer_message_threads_external', ['connectionId', 'externalThreadId'], { unique: true })
@Index('IDX_buyer_message_threads_order', ['internalOrderId'])
@Index('IDX_buyer_message_threads_last_message', ['lastMessageAt'])
@Index('IDX_buyer_message_threads_external_order', ['connectionId', 'externalOrderId'])
@Index('IDX_buyer_message_threads_unread', ['lastMessageAt'], { where: '"unread"' })
export class BuyerMessageThreadOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text' })
  externalThreadId!: string;

  @Column({ type: 'varchar', length: 16 })
  kind!: string;

  @Column({ type: 'text', nullable: true })
  internalOrderId!: string | null;

  @Column({ type: 'text', nullable: true })
  externalOrderId!: string | null;

  @Column({ type: 'text', nullable: true })
  offerExternalId!: string | null;

  @Column({ type: 'text', nullable: true })
  offerTitle!: string | null;

  @Column({ type: 'text', nullable: true })
  subject!: string | null;

  @Column({ type: 'text', nullable: true })
  buyerLabel!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastMessageAt!: Date | null;

  @Column({ type: 'varchar', length: 8, nullable: true })
  lastMessageAuthor!: string | null;

  @Column({ type: 'text', nullable: true })
  lastMessagePreview!: string | null;

  /** Unread for the seller. Set by the channel on ingest; cleared when opened in OpenLinker. */
  @Column({ type: 'boolean', default: false })
  unread!: boolean;

  @Column({ type: 'text', nullable: true })
  claimStatus!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  claimReplyDeadlineAt!: Date | null;

  @Column({ type: 'boolean', default: false })
  closed!: boolean;

  @Column({ type: 'text', nullable: true })
  channelUrl!: string | null;

  /** When an operator last opened the thread in OpenLinker. */
  @Column({ type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  readByUserId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
