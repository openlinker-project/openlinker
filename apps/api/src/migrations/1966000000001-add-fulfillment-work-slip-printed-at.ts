/**
 * Add `fulfillment_works."slipPrintedAt"` (#4369)
 *
 * When the parcel's packing slip (the priceless slip of a gift order) was FIRST
 * fetched for printing at the bench, or `NULL` if never. The third sibling of
 * `invoicePrintedAt` / `labelPrintedAt`: fill-in-when-NULL (a reprint never moves
 * it), display-only (no `version` bump), nullable with no default and no
 * backfill - pretending an old parcel's slip was printed would fabricate history.
 * No index: it is read only inside the per-work parcel projection, keyed on `id`.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFulfillmentWorkSlipPrintedAt1966000000001 implements MigrationInterface {
  name = 'AddFulfillmentWorkSlipPrintedAt1966000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fulfillment_works" ADD COLUMN IF NOT EXISTS "slipPrintedAt" TIMESTAMPTZ`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fulfillment_works" DROP COLUMN IF EXISTS "slipPrintedAt"`);
  }
}
