/**
 * Courier Handover ORM Entity (#831)
 *
 * The protocol is stored, not re-rendered on download: the courier signs one
 * specific paper, and DHL's protocol covers a whole day, so a later render is
 * not the same document. First `bytea` column in the repo; protocols are tens
 * of KB.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('courier_handovers')
@Index('IDX_courier_handovers_connection_created', ['connectionId', 'createdAt'])
export class CourierHandoverOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text', nullable: true })
  protocolContentType!: string | null;

  @Column({ type: 'bytea', nullable: true })
  protocolBody!: Buffer | null;

  /** `later` | `failed` when the carrier gave no protocol for this handover. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  protocolIssue!: string | null;

  @Column({ type: 'text', nullable: true })
  protocolIssueMessage!: string | null;

  @Column({ type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  /** `operator` (handed over at the desk) | `carrier` (the carrier reported the pickup). */
  @Column({ type: 'varchar', length: 16, default: 'operator' })
  source!: string;

  @Column({ type: 'timestamptz' })
  createdAt!: Date;
}
