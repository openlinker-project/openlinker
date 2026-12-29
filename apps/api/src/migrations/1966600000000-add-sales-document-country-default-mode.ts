/**
 * Add `sales_document_country_defaults.mode` (#4507)
 *
 * The country default becomes the country's LAST ROW: `document` (route to
 * its kind and connection, every existing row), `inherit` (fall through to
 * Rest of world) or `hold` (hold on purpose). `document_kind` and
 * `connection_id` become nullable and a CHECK pairs them with the mode. The
 * ORM entity declares the same column and CHECK under the same name, so the
 * migration and `synchronize` (the integration harness) build one shape.
 *
 * The data step keeps today's outcomes. Before #4507 a country with an
 * active rule and no default held every order no rule matched; after it a
 * country with no row falls through to Rest of world. So every such country
 * gets an explicit `hold` row here. Draft rules never counted (#4488), and
 * Rest of world (`*`) is left alone: it has nothing to fall through to, so no
 * row and `hold` already decide the same.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSalesDocumentCountryDefaultMode1966600000000 implements MigrationInterface {
  name = 'AddSalesDocumentCountryDefaultMode1966600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_document_country_defaults" ADD COLUMN IF NOT EXISTS "mode" varchar(16) NOT NULL DEFAULT 'document'`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_document_country_defaults" ALTER COLUMN "document_kind" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_document_country_defaults" ALTER COLUMN "connection_id" DROP NOT NULL`,
    );
    await queryRunner.query(`
      ALTER TABLE "sales_document_country_defaults" ADD CONSTRAINT "CHK_sales_document_country_defaults_mode" CHECK (
        ("mode" = 'document' AND "document_kind" IS NOT NULL AND "connection_id" IS NOT NULL)
        OR ("mode" IN ('inherit', 'hold') AND "document_kind" IS NULL AND "connection_id" IS NULL)
      )
    `);
    await queryRunner.query(`
      INSERT INTO "sales_document_country_defaults" ("country", "mode")
      SELECT DISTINCT r."country", 'hold'
        FROM "sales_document_rules" r
       WHERE r."status" = 'active'
         AND r."country" <> '*'
         AND NOT EXISTS (
           SELECT 1 FROM "sales_document_country_defaults" d WHERE d."country" = r."country"
         )
      ON CONFLICT ("country") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // A row without a kind and a connection cannot exist under the old shape.
    // Dropping a `hold` row restores the pre-#4507 hold anyway (a country with
    // rules and no row held); an `inherit` row is lost.
    await queryRunner.query(
      `DELETE FROM "sales_document_country_defaults" WHERE "mode" IN ('inherit', 'hold')`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_document_country_defaults" DROP CONSTRAINT IF EXISTS "CHK_sales_document_country_defaults_mode"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_document_country_defaults" ALTER COLUMN "connection_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_document_country_defaults" ALTER COLUMN "document_kind" SET NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "sales_document_country_defaults" DROP COLUMN IF EXISTS "mode"`);
  }
}
