import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4624 E1: `returns.sourceCancelledSeenAt` - when OpenLinker first saw the
 * channel report the return cancelled (Shopify `CANCELED`). OpenLinker's own
 * observation instant, because no channel reports one. NULL for every
 * existing row: nothing recorded a cancellation before this column.
 */
export class AddReturnSourceCancelledSeenAt1968462700000 implements MigrationInterface {
  name = 'AddReturnSourceCancelledSeenAt1968462700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "returns" ADD "sourceCancelledSeenAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "returns" DROP COLUMN "sourceCancelledSeenAt"`);
  }
}
