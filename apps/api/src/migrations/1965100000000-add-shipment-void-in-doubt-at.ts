/**
 * A void the carrier did not confirm (#4334): `shipments.voidInDoubtAt`.
 *
 * A failed carrier void leaves the row in its old status on purpose (it stays
 * retryable), so nothing recorded that the label could not be trusted and a
 * reload showed it as a good label. NULL = no in-doubt void, which every
 * existing row is.
 *
 * Declared on the ORM entity as well, because the integration harness builds
 * schema by `synchronize`. `timestamp` without zone, like every other
 * timestamp on this table.
 *
 * Generated: 2026-11-30 (synthetic sequential prefix per docs/migrations.md rule 3).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShipmentVoidInDoubtAt1965100000000 implements MigrationInterface {
  name = 'AddShipmentVoidInDoubtAt1965100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "shipments" ADD COLUMN "voidInDoubtAt" TIMESTAMP`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "shipments" DROP COLUMN "voidInDoubtAt"`);
  }
}
