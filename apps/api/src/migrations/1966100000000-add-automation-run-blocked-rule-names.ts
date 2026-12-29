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
 *
 * Re-prefixed from `1942500000000` so it sorts above main's tail and the open
 * pack-bench branches. A database that ran the branch under the old class name
 * gets that orphan `migrations` row removed first (docs/migrations.md § 6); the
 * guarded DDL then re-applies as a no-op.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAutomationRunBlockedRuleNames1966100000000 implements MigrationInterface {
  name = 'AddAutomationRunBlockedRuleNames1966100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "migrations" WHERE "name" = $1`, [
      'AddAutomationRunBlockedRuleNames1942500000000',
    ]);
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
