import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4667: the connections page shows, for every connection, the orders of today
 * and the time of the last one. Without these two indexes that is a scan of the
 * whole table. The second one serves sources that report no placement time.
 *
 * Plain `CREATE INDEX`, not `CONCURRENTLY`: TypeORM runs each migration in a
 * transaction.
 */
export class AddOrderActivityIndexes1968472000000 implements MigrationInterface {
  name = 'AddOrderActivityIndexes1968472000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "IDX_order_records_connection_placedAt" ON "order_records" ("sourceConnectionId", "placedAt")`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_order_records_connection_createdAt_unplaced" ON "order_records" ("sourceConnectionId", "createdAt") WHERE "placedAt" IS NULL`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_order_records_connection_createdAt_unplaced"`);
    await queryRunner.query(`DROP INDEX "IDX_order_records_connection_placedAt"`);
  }
}
