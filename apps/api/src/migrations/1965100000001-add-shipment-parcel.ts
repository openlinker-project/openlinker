/**
 * The parcel a label was bought with (#4336): `shipments.parcel*` columns.
 *
 * The parcel was on `GenerateLabelCommand` and went to the carrier, but was not
 * stored, so the bench and the order page could not say which size or weight a
 * label was bought for. All nullable and NOT backfilled: a shipment created
 * before this reads `parcel: null`, which is the honest answer, because nothing
 * recorded what it was bought with.
 *
 * Declared on the ORM entity as well, because the integration harness builds
 * schema by `synchronize`.
 *
 * Generated: 2026-11-30 (synthetic sequential prefix per docs/migrations.md rule 3).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShipmentParcel1965100000001 implements MigrationInterface {
  name = 'AddShipmentParcel1965100000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipments" ` +
        `ADD COLUMN "parcelTemplate" character varying(32), ` +
        `ADD COLUMN "parcelLengthMm" integer, ` +
        `ADD COLUMN "parcelWidthMm" integer, ` +
        `ADD COLUMN "parcelHeightMm" integer, ` +
        `ADD COLUMN "parcelWeightGrams" integer`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipments" ` +
        `DROP COLUMN "parcelWeightGrams", DROP COLUMN "parcelHeightMm", ` +
        `DROP COLUMN "parcelWidthMm", DROP COLUMN "parcelLengthMm", DROP COLUMN "parcelTemplate"`
    );
  }
}
