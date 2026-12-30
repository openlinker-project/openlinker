import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4670 (ADR-093): a firm owns connections. Every existing connection, whatever
 * its status, moves into one default firm; only the OMS connection
 * (`openlinker`) serves the whole install and stays out. The firm gets no name,
 * because a migration does not know the reader's language: the screen shows
 * "Moja firma" / "My company". An install without connections gets no firm.
 *
 * The assignment is raw SQL, so `updatedAt` and every other column stay as they
 * were. `statusChangedAt` stays NULL: the moment was never recorded.
 */
export class CreateFirms1968470000000 implements MigrationInterface {
  name = 'CreateFirms1968470000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "firms" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" text,
        "nameKey" text,
        "color" text NOT NULL DEFAULT '#3a6fd0',
        "isDefault" boolean NOT NULL DEFAULT false,
        "skippedSteps" jsonb NOT NULL DEFAULT '[]',
        "setupPlan" jsonb,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_firms" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_firms_name_key" ON "firms" ("nameKey")`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_firms_default" ON "firms" ("isDefault") WHERE "isDefault" = true`
    );
    await queryRunner.query(`
      CREATE TABLE "connection_firm_shares" (
        "connectionId" uuid NOT NULL,
        "firmId" uuid NOT NULL,
        CONSTRAINT "PK_connection_firm_shares" PRIMARY KEY ("connectionId", "firmId"),
        CONSTRAINT "FK_connection_firm_shares_connection" FOREIGN KEY ("connectionId") REFERENCES "connections"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_connection_firm_shares_firm" FOREIGN KEY ("firmId") REFERENCES "firms"("id") ON DELETE RESTRICT
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_connection_firm_shares_firm" ON "connection_firm_shares" ("firmId")`
    );
    await queryRunner.query(`ALTER TABLE "connections" ADD "firmId" uuid`);
    await queryRunner.query(`ALTER TABLE "connections" ADD "statusChangedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`CREATE INDEX "IDX_connections_firm" ON "connections" ("firmId")`);

    await queryRunner.query(`
      INSERT INTO "firms" ("isDefault")
      SELECT true WHERE EXISTS (SELECT 1 FROM "connections" WHERE "platformType" <> 'openlinker')`);
    await queryRunner.query(`
      UPDATE "connections" SET "firmId" = (SELECT "id" FROM "firms" WHERE "isDefault" = true)
      WHERE "platformType" <> 'openlinker'`);

    await queryRunner.query(
      `ALTER TABLE "connections" ADD CONSTRAINT "FK_connections_firm" FOREIGN KEY ("firmId") REFERENCES "firms"("id") ON DELETE RESTRICT`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "connections" DROP CONSTRAINT "FK_connections_firm"`);
    await queryRunner.query(`DROP INDEX "IDX_connections_firm"`);
    await queryRunner.query(`ALTER TABLE "connections" DROP COLUMN "statusChangedAt"`);
    await queryRunner.query(`ALTER TABLE "connections" DROP COLUMN "firmId"`);
    await queryRunner.query(`DROP TABLE "connection_firm_shares"`);
    await queryRunner.query(`DROP TABLE "firms"`);
  }
}
