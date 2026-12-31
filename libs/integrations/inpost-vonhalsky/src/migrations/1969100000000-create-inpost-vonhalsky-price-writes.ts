/**
 * Create inpost_vonhalsky_price_writes (#4764)
 *
 * The newest price that OpenLinker wrote to each InPost Von Halsky offer, and
 * what a later read of the offer showed. See `VonHalskyPriceWriteOrmEntity`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateInpostVonhalskyPriceWrites1969100000000 implements MigrationInterface {
  name = 'CreateInpostVonhalskyPriceWrites1969100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "inpost_vonhalsky_price_writes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "connectionId" uuid NOT NULL,
        "offerId" character varying NOT NULL,
        "amountMinor" integer NOT NULL,
        "amountBeforeMinor" integer,
        "status" character varying NOT NULL,
        "version" integer NOT NULL DEFAULT 1,
        "commandId" character varying,
        "sentAt" TIMESTAMP WITH TIME ZONE,
        "amountReadMinor" integer,
        "reason" text,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_inpost_vonhalsky_price_writes" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_inpost_vonhalsky_price_writes_offer"
      ON "inpost_vonhalsky_price_writes" ("connectionId", "offerId")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_inpost_vonhalsky_price_writes_pending"
      ON "inpost_vonhalsky_price_writes" ("connectionId", "updatedAt")
      WHERE "status" = 'pending'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "inpost_vonhalsky_price_writes"`);
  }
}
