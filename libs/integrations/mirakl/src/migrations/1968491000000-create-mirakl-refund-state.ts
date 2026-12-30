/**
 * Create mirakl_refund_attempts and mirakl_sent_line_refunds (#4284)
 *
 * The refund state the Mirakl executor and reader share: the refund keys sent
 * through OR28 and the line refund ids OpenLinker created. See
 * `MiraklRefundAttemptOrmEntity` and `MiraklSentLineRefundOrmEntity`.
 *
 * Earlier builds of this branch ran it as 1967100000000 and 1968467000000, so
 * those `migrations` rows are removed and every statement is `IF NOT EXISTS`.
 *
 * @module libs/integrations/mirakl/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateMiraklRefundState1968491000000 implements MigrationInterface {
  name = 'CreateMiraklRefundState1968491000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "migrations" WHERE "name" IN ('CreateMiraklRefundState1967100000000', 'CreateMiraklRefundState1968467000000')`
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mirakl_refund_attempts" (
        "connectionId" uuid NOT NULL,
        "keyHash" character varying(64) NOT NULL,
        "state" character varying NOT NULL,
        "providerRefundId" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mirakl_refund_attempts" PRIMARY KEY ("connectionId", "keyHash")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mirakl_sent_line_refunds" (
        "connectionId" uuid NOT NULL,
        "lineRefundId" character varying NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mirakl_sent_line_refunds" PRIMARY KEY ("connectionId", "lineRefundId")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "mirakl_sent_line_refunds"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mirakl_refund_attempts"`);
  }
}
