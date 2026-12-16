/**
 * Courier Handover ORM Entity (#831)
 *
 * The protocol itself lives in `courier_handover_protocols` (one row per part);
 * `protocolContentType` here only says that one was stored.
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
