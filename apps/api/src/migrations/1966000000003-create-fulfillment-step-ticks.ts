/**
 * Create `fulfillment_step_ticks` (#4371)
 *
 * One row per `(workLineId, stepIndex)` a packer ticked at the bench. The pair is
 * the primary key (a repeated tick is a no-op the database enforces), `workId` is
 * denormalised so a reopen clears by work, and the FK to `fulfillment_works`
 * cascades: a tick is meaningless without its work. Names match the ORM entity's
 * exactly - the integration harness builds schema by `synchronize`.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateFulfillmentStepTicks1966000000003 implements MigrationInterface {
  name = 'CreateFulfillmentStepTicks1966000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "fulfillment_step_ticks" (
        "workLineId" text NOT NULL,
        "stepIndex" integer NOT NULL,
        "workId" text NOT NULL,
        "tickedAt" TIMESTAMPTZ NOT NULL,
        "tickedByUserId" uuid,
        CONSTRAINT "PK_fulfillment_step_ticks" PRIMARY KEY ("workLineId", "stepIndex"),
        CONSTRAINT "FK_fulfillment_step_ticks_work" FOREIGN KEY ("workId")
          REFERENCES "fulfillment_works" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_fulfillment_step_ticks_work" ON "fulfillment_step_ticks" ("workId")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "fulfillment_step_ticks"`);
  }
}
