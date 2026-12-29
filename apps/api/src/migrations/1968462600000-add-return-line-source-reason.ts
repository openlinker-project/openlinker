/**
 * Add Return Line Source Reason Migration (#4624 E1)
 *
 * Two additive, nullable columns on `return_lines`: the source's own reason
 * code, verbatim, and the source's own label for it when it sends one.
 *
 * `reason` stays the five-value `RefundReason` reporting axis. The live run of
 * 2026-12-21 showed that axis alone loses what the buyer said: Allegro's
 * `DONT_LIKE_IT` and Shopify's `SIZE_TOO_SMALL` both read as `other`. The code
 * is kept for display and for the reasons report; it never replaces `reason`.
 *
 * No backfill: rows written before this hold NULL until the next re-read of
 * their return refreshes them through the ordinary upsert.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReturnLineSourceReason1968462600000 implements MigrationInterface {
  name = 'AddReturnLineSourceReason1968462600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "return_lines" ADD COLUMN IF NOT EXISTS "sourceReasonCode" text`
    );
    await queryRunner.query(
      `ALTER TABLE "return_lines" ADD COLUMN IF NOT EXISTS "sourceReasonLabel" text`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN IF EXISTS "sourceReasonLabel"`);
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN IF EXISTS "sourceReasonCode"`);
  }
}
