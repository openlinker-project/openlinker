/**
 * Fulfillment Step Tick ORM Entity (#4371)
 *
 * One row per `(workLineId, stepIndex)`: a packer ticked this packing step of
 * this parcel line. The pair is the primary key, so a second tick is a no-op the
 * database enforces. Rows are deleted when the parcel is reopened (ticks reset).
 *
 * The FK to `fulfillment_works` lives in the migration only, like its siblings.
 *
 * @module libs/core/src/fulfillment/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('fulfillment_step_ticks')
@Index('IDX_fulfillment_step_ticks_work', ['workId'])
export class FulfillmentStepTickOrmEntity {
  @PrimaryColumn({ type: 'text', primaryKeyConstraintName: 'PK_fulfillment_step_ticks' })
  workLineId!: string;

  @PrimaryColumn({ type: 'int', primaryKeyConstraintName: 'PK_fulfillment_step_ticks' })
  stepIndex!: number;

  /** References `fulfillment_works.id`; denormalised so a reopen clears by work. */
  @Column({ type: 'text' })
  workId!: string;

  @Column({ type: 'timestamptz' })
  tickedAt!: Date;

  @Column({ type: 'uuid', nullable: true })
  tickedByUserId!: string | null;

  /** The step's text when it was ticked; a tick counts only while it still matches. */
  @Column({ type: 'text', nullable: true })
  stepText!: string | null;
}
