import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4624 E4: a return can be a complaint (a defect claim). Its kind, the
 * decision deadline and the buyer's ask come from the source; whether the item
 * must come back and the decision are the operator's. Every existing row is a
 * plain return, so `kind` defaults to 'return' and the rest stay NULL.
 */
export class AddReturnComplaint1968464000000 implements MigrationInterface {
  name = 'AddReturnComplaint1968464000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "returns" ADD "kind" character varying(16) NOT NULL DEFAULT 'return'`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "deadlineAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "deadlineEffect" character varying(32)`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "customerWants" character varying(32)`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "itemReturn" character varying(32)`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "itemReturnAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "complaintDecision" character varying(32)`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "complaintDecisionAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "complaintDecisionMessage" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const column of [
      'complaintDecisionMessage',
      'complaintDecisionAt',
      'complaintDecision',
      'itemReturnAt',
      'itemReturn',
      'customerWants',
      'deadlineEffect',
      'deadlineAt',
      'kind',
    ]) {
      await queryRunner.query(`ALTER TABLE "returns" DROP COLUMN "${column}"`);
    }
  }
}
