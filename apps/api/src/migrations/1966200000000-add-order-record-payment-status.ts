/**
 * Add `order_records.paymentStatus` (#4439).
 *
 * A copy of `"orderSnapshot"->>'paymentStatus'` (`paid`, `cod`, `awaiting`,
 * `refunded`) in its own indexed column, so the orders list can filter by it
 * without counting through the snapshot JSONB (docs/engineering-standards.md
 * § When A Paginated Total Is Expensive). The repository rewrites it from the
 * snapshot on every write, so it never drifts from the snapshot it mirrors.
 *
 * Backfilled from the snapshot, unlike `paymentMethod` (#3294): there the value
 * had never been recorded anywhere, here it has been on every row all along.
 * Only the four known values are copied; anything else stays `NULL`, which is
 * what the read path makes of an unknown value too. Paged by primary key so one
 * statement never rewrites the whole table under a single lock.
 *
 * A plain `varchar` with no CHECK, like `paymentMethod`: the integration harness
 * builds schema by `synchronize`, which would not emit one.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

const PAGE_SIZE = 5000;

export class AddOrderRecordPaymentStatus1966200000000 implements MigrationInterface {
  name = 'AddOrderRecordPaymentStatus1966200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_records" ADD COLUMN IF NOT EXISTS "paymentStatus" varchar(16)`
    );

    let after = '';
    for (;;) {
      const rows = (await queryRunner.query(
        `WITH page AS (
           SELECT "internalOrderId" FROM "order_records"
           WHERE "internalOrderId" > $1
           ORDER BY "internalOrderId"
           LIMIT ${PAGE_SIZE}
         ), updated AS (
           UPDATE "order_records" r
           SET "paymentStatus" = r."orderSnapshot"->>'paymentStatus'
           FROM page
           WHERE r."internalOrderId" = page."internalOrderId"
             AND r."paymentStatus" IS NULL
             AND r."orderSnapshot"->>'paymentStatus' IN ('paid', 'cod', 'awaiting', 'refunded')
         )
         SELECT MAX("internalOrderId") AS last FROM page`,
        [after]
      )) as Array<{ last: string | null }>;
      const last = rows[0]?.last ?? null;
      if (last === null) {
        break;
      }
      after = last;
    }

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_order_records_paymentStatus" ON "order_records" ("paymentStatus")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_order_records_paymentStatus"`);
    await queryRunner.query(`ALTER TABLE "order_records" DROP COLUMN IF EXISTS "paymentStatus"`);
  }
}
