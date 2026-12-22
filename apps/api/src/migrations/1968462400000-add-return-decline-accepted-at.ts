/**
 * Add Return Decline Accepted At Migration (#4624)
 *
 * One additive, nullable column on `returns`: when the source ACCEPTED a decline
 * OpenLinker sent, on OpenLinker's own clock.
 *
 * `declinedAt` must carry the source's own instant (#2336, ADR-060), and Shopify
 * reports none, so a Shopify return OpenLinker declined kept `declinedAt` NULL
 * and stayed in the "to receive" worklist for ever (live run 2026-12-21). This
 * column is a different fact - OpenLinker witnessing its own request being
 * accepted - so OL's clock is the honest sensor for it, and it never stands in
 * for `declinedAt`.
 *
 * No backfill: NULL means "no decline of ours was accepted without an instant".
 * No index: read only inside the segment predicates of rows already selected.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReturnDeclineAcceptedAt1968462400000 implements MigrationInterface {
  name = 'AddReturnDeclineAcceptedAt1968462400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "returns" ADD COLUMN IF NOT EXISTS "declineAcceptedAt" TIMESTAMP WITH TIME ZONE`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "returns" DROP COLUMN IF EXISTS "declineAcceptedAt"`);
  }
}
