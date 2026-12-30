/**
 * Create inpost_vonhalsky_listing_attempts (#4694)
 *
 * The newest create or reopen of each variant at InPost Von Halsky. See
 * `VonHalskyListingAttemptOrmEntity`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateInpostVonhalskyListingAttempts1968503000000 implements MigrationInterface {
  name = 'CreateInpostVonhalskyListingAttempts1968503000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "inpost_vonhalsky_listing_attempts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "connectionId" uuid NOT NULL,
        "externalId" character varying NOT NULL,
        "kind" character varying NOT NULL,
        "version" integer NOT NULL DEFAULT 1,
        "offerId" character varying,
        "commandId" character varying,
        "attemptedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_inpost_vonhalsky_listing_attempts" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_inpost_vonhalsky_listing_attempts_variant"
      ON "inpost_vonhalsky_listing_attempts" ("connectionId", "externalId")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_inpost_vonhalsky_listing_attempts_offer"
      ON "inpost_vonhalsky_listing_attempts" ("connectionId", "offerId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "inpost_vonhalsky_listing_attempts"`);
  }
}
