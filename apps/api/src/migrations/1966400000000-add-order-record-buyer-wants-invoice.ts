/**
 * Add `order_records."buyerWantsInvoice"` (#4437)
 *
 * Whether the buyer asked for an invoice at checkout - the fact a
 * `buyerWantsInvoice` sales-document rule condition reads. Nullable with no
 * default and no backfill: `NULL` means the source did not say, which is the
 * honest reading of every row that predates the column, and an unknown fact
 * never matches a rule. The ORM entity declares the same shape, so the
 * migration and `synchronize` (the integration harness) build the identical
 * column. No index: nothing filters orders by it in SQL yet.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrderRecordBuyerWantsInvoice1966400000000 implements MigrationInterface {
  name = 'AddOrderRecordBuyerWantsInvoice1966400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_records" ADD COLUMN IF NOT EXISTS "buyerWantsInvoice" boolean`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "order_records" DROP COLUMN IF EXISTS "buyerWantsInvoice"`);
  }
}
