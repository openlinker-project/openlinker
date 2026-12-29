/**
 * Add `order_records."isGiftOrder"` (#4368)
 *
 * "This order is a present" - the flag the pack bench reads to show a gift chip
 * and print a packing slip without prices instead of the invoice. It is named
 * `isGiftOrder` on purpose: "gift" already means a free ITEM line on this table's
 * neighbours (`giftUnits`, `order-gift.service.ts`).
 *
 * `NOT NULL DEFAULT false`: every existing order reads "not a present", which is
 * the honest reading of a flag nobody could have set. The ORM entity declares the
 * same default, so the migration and `synchronize` (the integration harness) build
 * the identical column. No index: nothing filters orders by it in SQL.
 *
 * Down drops the column; the flag is an operator/adapter assertion, not a fact
 * anything else derives from.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrderRecordIsGiftOrder1966000000000 implements MigrationInterface {
  name = 'AddOrderRecordIsGiftOrder1966000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_records" ADD COLUMN IF NOT EXISTS "isGiftOrder" boolean NOT NULL DEFAULT false`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "order_records" DROP COLUMN IF EXISTS "isGiftOrder"`);
  }
}
