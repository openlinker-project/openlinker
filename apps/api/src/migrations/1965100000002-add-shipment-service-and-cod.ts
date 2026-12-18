/**
 * What a label was bought as (#4337): `shipments.serviceCode`, `codAmount`,
 * `codCurrency`.
 *
 * The carrier service and the cash on delivery were sent on the label command
 * and then dropped, so the order page could not say which service a label was
 * bought for or what it collects. All nullable and NOT backfilled: a shipment
 * created before this reads `serviceCode: null` and no COD, which is the honest
 * answer, because nothing recorded it.
 *
 * Declared on the ORM entity as well, because the integration harness builds
 * schema by `synchronize`.
 *
 * Generated: 2026-11-30 (synthetic sequential prefix per docs/migrations.md rule 3).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShipmentServiceAndCod1965100000002 implements MigrationInterface {
  name = 'AddShipmentServiceAndCod1965100000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipments" ` +
        `ADD COLUMN "serviceCode" character varying(64), ` +
        `ADD COLUMN "codAmount" numeric(12,2), ` +
        `ADD COLUMN "codCurrency" character(3)`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipments" ` +
        `DROP COLUMN "codCurrency", DROP COLUMN "codAmount", DROP COLUMN "serviceCode"`
    );
  }
}
