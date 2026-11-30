/**
 * Add the per-connection shipping-notice record to `order_records` (#4383).
 *
 * `shippingNotice` (jsonb, keyed by connection id) remembers what each
 * connection (the source channel and every shop copy) answered when OpenLinker
 * told it the order shipped. Display state only: not a claim, not a retry gate.
 *
 * Nullable with no backfill: an order shipped before this migration has no
 * entry, which the read model reports as "nothing relayed".
 *
 * Generated: 2026-11-30 (synthetic sequential prefix per docs/migrations.md
 * rule 3).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrderShippingNotice1940900000000 implements MigrationInterface {
  name = 'AddOrderShippingNotice1940900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_records" ADD COLUMN IF NOT EXISTS "shippingNotice" jsonb`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "order_records" DROP COLUMN IF EXISTS "shippingNotice"`);
  }
}
