import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Which orders went to one shop because their account names it (ADR-093). */
export class AddOrderSentToChosenShop1968471000000 implements MigrationInterface {
  name = 'AddOrderSentToChosenShop1968471000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_records" ADD COLUMN "sentToChosenShop" boolean NOT NULL DEFAULT false`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "order_records" DROP COLUMN "sentToChosenShop"`);
  }
}
