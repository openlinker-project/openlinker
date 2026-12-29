/**
 * Add `sales_document_rules.status` (#4488)
 *
 * A rule is `draft` or `active`. A draft never routes and never collides, so
 * an operator can save a rule that would collide today and enable it once the
 * rival is gone. Every existing row becomes `active` through the column
 * default, so routing is unchanged by this migration.
 *
 * The `(country, conditions_hash, effective_from)` unique index becomes
 * partial on `status = 'active'` for the same reason: a draft identical to an
 * active rule must be savable. The ORM entity declares the same column, CHECK
 * and partial index, so the migration and `synchronize` (the integration
 * harness) build the identical shape.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSalesDocumentRuleStatus1966500000000 implements MigrationInterface {
  name = 'AddSalesDocumentRuleStatus1966500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_document_rules" ADD COLUMN IF NOT EXISTS "status" varchar(16) NOT NULL DEFAULT 'active'`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_document_rules" ADD CONSTRAINT "CHK_sales_document_rules_status" CHECK ("status" IN ('draft', 'active'))`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."UQ_sales_document_rules_country_hash_from"`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_sales_document_rules_country_hash_from"
        ON "sales_document_rules" ("country", "conditions_hash", "effective_from")
        WHERE "status" = 'active'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Drafts would break the full unique index and route as active rules once
    // the column is gone, so they are removed before the column.
    await queryRunner.query(`DELETE FROM "sales_document_rules" WHERE "status" = 'draft'`);
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."UQ_sales_document_rules_country_hash_from"`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_sales_document_rules_country_hash_from"
        ON "sales_document_rules" ("country", "conditions_hash", "effective_from")
    `);
    await queryRunner.query(
      `ALTER TABLE "sales_document_rules" DROP CONSTRAINT IF EXISTS "CHK_sales_document_rules_status"`,
    );
    await queryRunner.query(`ALTER TABLE "sales_document_rules" DROP COLUMN IF EXISTS "status"`);
  }
}
