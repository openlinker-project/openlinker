import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4624 E3: what the operator saw when a parcel was opened, and units parked
 * rather than disposed of.
 *
 * - `return_line_events.condition` - the condition grade recorded on a receipt
 *   act (new / opened / used / damaged). NULL for every existing act: none
 *   recorded one.
 * - `return_lines.condition` - the latest grade, for display.
 * - `return_lines.setAsideReason` / `quantitySetAside` - units taken out of
 *   the to-dispose pile without a disposition: `repair` (comes back after
 *   repair), `hold` (decide later), `send_back` (surplus going back to the
 *   buyer). They stay undisposed in the counters, so the stage keeps saying
 *   something is left to do.
 */
export class AddReturnConditionAndSetAside1968462800000 implements MigrationInterface {
  name = 'AddReturnConditionAndSetAside1968462800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "return_line_events" ADD "condition" character varying(16)`);
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "condition" character varying(16)`);
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "setAsideReason" character varying(16)`);
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "quantitySetAside" integer NOT NULL DEFAULT 0`);
    // Units found in the parcel beyond the announcement, kept apart so a source
    // re-sync adds them back to the announced count instead of dropping them.
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "quantityAdvisedExtra" integer NOT NULL DEFAULT 0`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "quantityAdvisedExtra"`);
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "quantitySetAside"`);
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "setAsideReason"`);
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "condition"`);
    await queryRunner.query(`ALTER TABLE "return_line_events" DROP COLUMN "condition"`);
  }
}
