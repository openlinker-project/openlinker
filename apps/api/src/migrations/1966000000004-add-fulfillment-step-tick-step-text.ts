/**
 * Add `fulfillment_step_ticks.stepText` (#4371)
 *
 * A tick remembers the text of the step it was given for. Steps are read live
 * from the product, so when the office reorders or rewrites them while a parcel
 * is open, a tick whose text no longer matches the step at its index stops
 * counting, and the `steps-pending` gate cannot pass for a step nobody did.
 * Nullable: a tick written before this column has no text and counts as not
 * ticked, which only asks the packer to tick it again.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFulfillmentStepTickStepText1966000000004 implements MigrationInterface {
  name = 'AddFulfillmentStepTickStepText1966000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fulfillment_step_ticks" ADD COLUMN IF NOT EXISTS "stepText" text`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fulfillment_step_ticks" DROP COLUMN IF EXISTS "stepText"`);
  }
}
