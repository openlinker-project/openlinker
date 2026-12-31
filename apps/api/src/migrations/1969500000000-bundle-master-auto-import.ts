/**
 * Automatic import of bundle compositions from the product master (#4770)
 *
 * `bundle_definitions` records who wrote each version: `source` is `operator`
 * or `master`, and `sourceConnectionId` names the product master of an imported
 * version. Existing versions stay `NULL`, which reads as `operator`, so the
 * first automatic import never overwrites a definition a person wrote.
 *
 * `bundle_master_imports` holds one row per bundle product of a product master:
 * what the last import did and, when it changed nothing, why. No FK: indexed
 * references by value, like `bundle_definitions`.
 *
 * Declared on the ORM entities as well, because the integration harness builds
 * schema by `synchronize`.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class BundleMasterAutoImport1969500000000 implements MigrationInterface {
  name = 'BundleMasterAutoImport1969500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "bundle_definitions"
        ADD COLUMN IF NOT EXISTS "source" text,
        ADD COLUMN IF NOT EXISTS "sourceConnectionId" uuid
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "bundle_master_imports" (
        "connectionId" uuid NOT NULL,
        "externalProductId" text NOT NULL,
        "productId" text NOT NULL,
        "variantId" text,
        "outcome" text NOT NULL,
        "reason" text,
        "detail" text,
        "componentIds" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "checkedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_bundle_master_imports" PRIMARY KEY ("connectionId", "externalProductId")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_bundle_master_imports_variant"
      ON "bundle_master_imports" ("variantId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_bundle_master_imports_outcome"
      ON "bundle_master_imports" ("outcome", "checkedAt")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "bundle_master_imports"`);
    await queryRunner.query(`
      ALTER TABLE "bundle_definitions"
        DROP COLUMN IF EXISTS "sourceConnectionId",
        DROP COLUMN IF EXISTS "source"
    `);
  }
}
