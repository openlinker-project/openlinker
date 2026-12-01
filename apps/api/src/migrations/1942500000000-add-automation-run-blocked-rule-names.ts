/**
 * Add `automation_runs.blockedByRuleNames` (#4418)
 *
 * A `blocked` run named the colliding rules by id only, so once one of them was
 * deleted the run log could not say which rules had collided. The column freezes
 * `{ ruleId: ruleName }` at write time, the way `ruleName` itself is frozen.
 *
 * Nullable with no default and no backfill: a row written before this reads
 * `NULL`, and the API fills those names from the live rule where it still
 * exists (and reports the rest as a deleted rule).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAutomationRunBlockedRuleNames1942500000000 implements MigrationInterface {
  name = 'AddAutomationRunBlockedRuleNames1942500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "automation_runs" ADD COLUMN IF NOT EXISTS "blockedByRuleNames" jsonb`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "automation_runs" DROP COLUMN IF EXISTS "blockedByRuleNames"`
    );
  }
}
