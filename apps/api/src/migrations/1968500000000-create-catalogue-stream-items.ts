/**
 * Create `catalogue_stream_items` (#4710)
 *
 * One row per (shop connection, variant) the catalogue stream has handled: the
 * fingerprint of the content last sent, when the publish was asked for, and the
 * `listing_creation_records` row that holds its outcome.
 *
 * No FK: indexed references by value, like the other listings tables. Nothing is
 * backfilled. A product that is in a shop already gets its row, without a publish, on
 * the first pass after an operator turns the stream on.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogueStreamItems1968500000000 implements MigrationInterface {
  name = 'CreateCatalogueStreamItems1968500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "catalogue_stream_items" (
        "connectionId" uuid NOT NULL,
        "internalVariantId" text NOT NULL,
        "fingerprint" text NOT NULL,
        "requestedAt" TIMESTAMP WITH TIME ZONE,
        "listingCreationRecordId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalogue_stream_items" PRIMARY KEY ("connectionId", "internalVariantId")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_catalogue_stream_items_record"
      ON "catalogue_stream_items" ("listingCreationRecordId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "catalogue_stream_items"`);
  }
}
