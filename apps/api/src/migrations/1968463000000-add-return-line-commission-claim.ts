import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4624 E2: the marketplace commission claim filed for a return line (Allegro
 * refund claims). The claim's id and status are kept verbatim, and when
 * OpenLinker filed it. NULL for every existing row: nothing filed a claim
 * before these columns.
 */
export class AddReturnLineCommissionClaim1968463000000 implements MigrationInterface {
  name = 'AddReturnLineCommissionClaim1968463000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "commissionClaimId" character varying(64)`);
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "commissionClaimStatus" character varying(64)`);
    await queryRunner.query(`ALTER TABLE "return_lines" ADD "commissionClaimedAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "commissionClaimedAt"`);
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "commissionClaimStatus"`);
    await queryRunner.query(`ALTER TABLE "return_lines" DROP COLUMN "commissionClaimId"`);
  }
}
