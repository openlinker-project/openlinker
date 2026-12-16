/**
 * Create `courier_handovers` + `courier_handover_shipments` (#831)
 *
 * A handover of a batch of parcels from one carrier account. Its signed
 * protocol is stored as bytes in `courier_handover_protocols`, one row per
 * part (DHL issues one per label day), and none for a carrier that issues none. `source` says whether the operator handed the parcels over or the
 * carrier reported the pickup itself. The shipment-keyed claim table makes a parcel handed over at most once.
 * No FK to `shipments`: a reference by value.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCourierHandovers1966935180000 implements MigrationInterface {
  name = 'CreateCourierHandovers1966935180000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "courier_handovers" (
        "id" text NOT NULL,
        "connectionId" uuid NOT NULL,
        "protocolContentType" text,
        "protocolIssue" varchar(16),
        "protocolIssueMessage" text,
        "createdByUserId" uuid,
        "source" varchar(16) NOT NULL DEFAULT 'operator',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_courier_handovers" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_courier_handovers_connection_created" ON "courier_handovers" ("connectionId", "createdAt")`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "courier_handover_shipments" (
        "shipmentId" text NOT NULL,
        "handoverId" text NOT NULL,
        CONSTRAINT "PK_courier_handover_shipments" PRIMARY KEY ("shipmentId"),
        CONSTRAINT "FK_courier_handover_shipments_handover" FOREIGN KEY ("handoverId")
          REFERENCES "courier_handovers" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_courier_handover_shipments_handover" ON "courier_handover_shipments" ("handoverId")`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "courier_handover_protocols" (
        "handoverId" text NOT NULL,
        "part" integer NOT NULL,
        "label" varchar(32),
        "contentType" text NOT NULL,
        "body" bytea NOT NULL,
        CONSTRAINT "PK_courier_handover_protocols" PRIMARY KEY ("handoverId", "part"),
        CONSTRAINT "FK_courier_handover_protocols_handover" FOREIGN KEY ("handoverId")
          REFERENCES "courier_handovers" ("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "courier_handover_protocols"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "courier_handover_shipments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "courier_handovers"`);
  }
}
