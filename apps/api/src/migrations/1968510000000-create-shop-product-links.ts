/**
 * Create `shop_product_link_checks` and `shop_product_links` (#4729)
 *
 * The check of one shop (one row per connection) and the products it found there, each
 * beside the catalogue variant it matches. No FK: indexed references by value, like the
 * other listings tables. Nothing is backfilled; the rows come from a check an operator
 * starts.
 *
 * `product_variants` also gets an index on `productId`. The check asks for the siblings
 * of every matched variant, and without the index each question reads the whole table.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateShopProductLinks1968510000000 implements MigrationInterface {
  name = 'CreateShopProductLinks1968510000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "shop_product_link_checks" (
        "connectionId" uuid NOT NULL,
        "checkId" uuid NOT NULL,
        "phase" text NOT NULL,
        "cursor" text,
        "step" integer NOT NULL DEFAULT 0,
        "readCount" integer NOT NULL DEFAULT 0,
        "approvedByUserId" text,
        "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "finishedAt" TIMESTAMP WITH TIME ZONE,
        "failedAt" TIMESTAMP WITH TIME ZONE,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_shop_product_link_checks" PRIMARY KEY ("connectionId")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "shop_product_links" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "connectionId" uuid NOT NULL,
        "checkId" uuid NOT NULL,
        "externalProductId" text NOT NULL,
        "externalParentProductId" text,
        "externalVariantId" text,
        "name" text NOT NULL,
        "variantName" text,
        "sku" text,
        "barcode" text,
        "url" text,
        "status" text NOT NULL DEFAULT 'pending',
        "reason" text,
        "method" text,
        "variantId" text,
        "candidateVariantIds" jsonb NOT NULL DEFAULT '[]',
        "approvedAt" TIMESTAMP WITH TIME ZONE,
        "approvedByUserId" text,
        CONSTRAINT "PK_shop_product_links" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_shop_product_links_product"
      ON "shop_product_links" ("connectionId", "externalProductId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_shop_product_links_status"
      ON "shop_product_links" ("connectionId", "status", "name", "id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_shop_product_links_parent"
      ON "shop_product_links" ("connectionId", "externalParentProductId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_shop_product_links_variant"
      ON "shop_product_links" ("connectionId", "variantId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_shop_product_links_sku"
      ON "shop_product_links" ("connectionId", "sku")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_shop_product_links_barcode"
      ON "shop_product_links" ("connectionId", "barcode")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_product_variants_productId"
      ON "product_variants" ("productId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_product_variants_productId"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "shop_product_links"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "shop_product_link_checks"`);
  }
}
