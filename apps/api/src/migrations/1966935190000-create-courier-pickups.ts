/**
 * Create `courier_pickups` + `courier_pickup_shipments` (#831)
 *
 * One booked courier visit per row. The partial unique index on the join
 * table keeps a parcel on at most one live pickup; a refused or cancelled
 * pickup sets `active` false and frees its parcels. No FKs to `shipments`.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCourierPickups1966935190000 implements MigrationInterface {
  name = 'CreateCourierPickups1966935190000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "courier_pickups" (
        "id" text NOT NULL,
        "connectionId" uuid NOT NULL,
        "carrier" text,
        "status" text NOT NULL,
        "windowDate" text,
        "windowFrom" text,
        "windowTo" text,
        "readyDate" text,
        "providerCommandId" text,
        "providerPickupId" text,
        "carrierPickupReference" text,
        "providerCode" text,
        "errorMessage" text,
        "createdByUserId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_courier_pickups" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_courier_pickups_connection_created" ON "courier_pickups" ("connectionId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_courier_pickups_status" ON "courier_pickups" ("status")`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "courier_pickup_shipments" (
        "courierPickupId" text NOT NULL,
        "shipmentId" text NOT NULL,
        "active" boolean NOT NULL DEFAULT true,
        "rejected" boolean NOT NULL DEFAULT false,
        CONSTRAINT "PK_courier_pickup_shipments" PRIMARY KEY ("courierPickupId", "shipmentId"),
        CONSTRAINT "FK_courier_pickup_shipments_pickup" FOREIGN KEY ("courierPickupId")
          REFERENCES "courier_pickups" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_courier_pickup_shipments_active_shipment" ON "courier_pickup_shipments" ("shipmentId") WHERE "active" = true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "courier_pickup_shipments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "courier_pickups"`);
  }
}
