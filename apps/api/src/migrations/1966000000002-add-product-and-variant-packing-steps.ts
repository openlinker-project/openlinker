/**
 * Add `products."packingSteps"` and `product_variants."packingSteps"` (#4370)
 *
 * The office's "do this before the box closes" steps, as a jsonb list of
 * `{ text }` with `'[]'` as the default so every existing row reads "no steps".
 * OpenLinker-owned: no master sync writes the column (the upsert never carries
 * it), so a product sync cannot overwrite what was typed here. At most nine steps
 * per row is a service rule, not a constraint: the harness builds schema by
 * `synchronize`, which would not emit a CHECK, so a constraint present only here
 * would hold in production and silently not in tests.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProductAndVariantPackingSteps1966000000002 implements MigrationInterface {
  name = 'AddProductAndVariantPackingSteps1966000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "packingSteps" jsonb NOT NULL DEFAULT '[]'`
    );
    await queryRunner.query(
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "packingSteps" jsonb NOT NULL DEFAULT '[]'`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "product_variants" DROP COLUMN IF EXISTS "packingSteps"`);
    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "packingSteps"`);
  }
}
