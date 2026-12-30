import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #3597: the buyer blocklist, and on `order_holds` the entries a held order
 * matched. Additive; existing holds have none.
 */
export class CreateBuyerBlocklist1968480000000 implements MigrationInterface {
  name = 'CreateBuyerBlocklist1968480000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "buyer_blocklist_entries" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "type" character varying(32) NOT NULL,
        "valueHash" character varying(64) NOT NULL,
        "value" text,
        "connectionId" uuid,
        "reason" text,
        "addedByUserId" text NOT NULL,
        "addedByUsername" text NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_buyer_blocklist_entries" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_buyer_blocklist_entries_value_hash" ON "buyer_blocklist_entries" ("valueHash")`,
    );
    await queryRunner.query(`ALTER TABLE "order_holds" ADD "blocklistHits" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "order_holds" DROP COLUMN "blocklistHits"`);
    await queryRunner.query(`DROP TABLE "buyer_blocklist_entries"`);
  }
}
