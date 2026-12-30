import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4749: marketplace offers an offer scan read and could not link to a product.
 *
 * Offers are linked automatically only after a product master was imported once.
 * A master that exists already counts as imported, so its offers go on linking.
 */
export class CreateUnlinkedOffers1968511000000 implements MigrationInterface {
  name = 'CreateUnlinkedOffers1968511000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "unlinked_offers" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "connectionId" uuid NOT NULL,
        "externalOfferId" text NOT NULL,
        "name" text,
        "externalRef" text,
        "sku" text,
        "ean" text,
        "gtin" text,
        "publicationStatus" text,
        "reason" text NOT NULL,
        "firstSeenAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "lastSeenAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_unlinked_offers" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_unlinked_offers_connection_offer" ON "unlinked_offers" ("connectionId", "externalOfferId")`,
    );
    await queryRunner.query(`
      INSERT INTO "connection_cursors" ("connectionId", "cursorKey", "value")
      SELECT "id",
             'master.product.firstImportedAt:connection:' || "id"::text,
             '1970-01-01T00:00:00.000Z'
        FROM "connections"
       WHERE "enabledCapabilities" ? 'ProductMaster'
      ON CONFLICT DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "connection_cursors" WHERE "cursorKey" LIKE 'master.product.firstImportedAt:%'`,
    );
    await queryRunner.query(`DROP TABLE "unlinked_offers"`);
  }
}
