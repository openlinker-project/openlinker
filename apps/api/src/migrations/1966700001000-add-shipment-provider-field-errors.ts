/**
 * The carrier's per-field rejection reasons (#4462): `shipments.providerFieldErrors`.
 *
 * A failed label kept only `errorMessage` + `providerCode`, so after a reload the
 * order page showed the carrier's generic "validation errors" sentence without
 * saying which field it refused (e.g. an InPost locker that does not exist).
 * NULL = none reported, which every existing row is; nothing is backfilled.
 *
 * Declared on the ORM entity as well, because the integration harness builds
 * schema by `synchronize`.
 *
 * Generated: 2026-12-10 (synthetic sequential prefix per docs/migrations.md rule 3).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShipmentProviderFieldErrors1966700001000 implements MigrationInterface {
  name = 'AddShipmentProviderFieldErrors1966700001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "shipments" ADD COLUMN "providerFieldErrors" JSONB`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "shipments" DROP COLUMN "providerFieldErrors"`);
  }
}
