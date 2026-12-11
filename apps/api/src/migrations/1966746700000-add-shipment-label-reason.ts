/**
 * Additional labels for one order (#4467): `shipments.labelReason`,
 * `replacesShipmentId`, `supersededAt`.
 *
 * `labelReason` says why a label was added after the order's first one
 * (`second-parcel` or `replacement`); `replacesShipmentId` points at the label a
 * replacement took over from. Both nullable and NOT backfilled: every existing
 * shipment is an order's ordinary label, which is what `NULL` means.
 *
 * `supersededAt` marks an OLD label that a replacement took over from while the
 * carrier refused to cancel it (InPost refuses once a label exists): it stays
 * at the carrier, but it no longer counts for the order.
 *
 * No foreign key on `replacesShipmentId`: a reference by value, like
 * `fulfillmentWorkId` - the cancelled row it names stays in the table.
 *
 * Declared on the ORM entity as well, because the integration harness builds
 * schema by `synchronize`.
 *
 * Generated: 2026-12-10 (synthetic prefix carrying the issue number, per
 * docs/migrations.md rule 3, so it cannot collide with a sibling branch).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShipmentLabelReason1966746700000 implements MigrationInterface {
  name = 'AddShipmentLabelReason1966746700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipments" ` +
        `ADD COLUMN "labelReason" character varying(32), ` +
        `ADD COLUMN "replacesShipmentId" text, ` +
        `ADD COLUMN "supersededAt" TIMESTAMP`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipments" ` +
        `DROP COLUMN "supersededAt", DROP COLUMN "replacesShipmentId", DROP COLUMN "labelReason"`
    );
  }
}
