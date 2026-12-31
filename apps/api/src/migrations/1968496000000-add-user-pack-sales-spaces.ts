/**
 * Which sales spaces a packer may pack for (#4667). NULL is all of them, so
 * nobody loses access on the day of the update.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserPackSalesSpaces1968496000000 implements MigrationInterface {
  name = 'AddUserPackSalesSpaces1968496000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "pack_sales_space_ids" uuid array`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "pack_sales_space_ids"`);
  }
}
