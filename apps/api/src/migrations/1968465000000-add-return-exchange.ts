import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4624 E5: a return settled as an exchange remembers the replacement order -
 * where it was created and its number there. `exchangeRequestedAt` is claimed
 * before the create (at most one exchange per return); every existing row has
 * none, so all four stay NULL.
 */
export class AddReturnExchange1968465000000 implements MigrationInterface {
  name = 'AddReturnExchange1968465000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "returns" ADD "exchangeConnectionId" character varying(64)`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "exchangeExternalOrderId" character varying(128)`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "exchangeRequestedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "returns" ADD "exchangeCreatedAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const column of ['exchangeCreatedAt', 'exchangeRequestedAt', 'exchangeExternalOrderId', 'exchangeConnectionId']) {
      await queryRunner.query(`ALTER TABLE "returns" DROP COLUMN "${column}"`);
    }
  }
}
