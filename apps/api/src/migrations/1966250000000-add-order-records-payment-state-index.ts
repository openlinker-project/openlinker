/**
 * Expression index for the orders-list payment-state filter (#4440).
 *
 * `?paymentStatus=` filters on the effective payment state: the snapshot's
 * `paymentStatus`, with cash on delivery folded in exactly like
 * `isCashOnDeliveryOrder` (status `cod` OR `paymentMethod = 'cash_on_delivery'`).
 * The value lives in jsonb, so without this index the list total scans the
 * table (docs/engineering-standards.md, When A Paginated Total Is Expensive).
 *
 * An expression index rather than a denormalised column: nothing to keep in
 * step on every snapshot writer, no backfill, and it cannot disagree with the
 * snapshot. Postgres uses it only for a query expression of the SAME shape, so
 * it must stay identical to `OrderRecordRepository.PAYMENT_STATE_EXPR`. The SQL
 * is copied here on purpose: a migration must keep meaning what it meant when
 * it ran.
 *
 * Declared on the ORM entity with `synchronize: false`, so `migration:generate`
 * neither drops nor recreates it; the `synchronize`-built test schema does not
 * carry it, which costs speed there, never correctness.
 *
 * Generated: 2026-12-03 (synthetic sequential prefix per docs/migrations.md
 * rule 3).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrderRecordsPaymentStateIndex1966250000000 implements MigrationInterface {
  name = 'AddOrderRecordsPaymentStateIndex1966250000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_order_records_payment_state" ON "order_records" ((` +
        `CASE WHEN "paymentMethod" = 'cash_on_delivery' ` +
        `OR ("orderSnapshot"->>'paymentStatus') = 'cod' ` +
        `THEN 'cod' ELSE ("orderSnapshot"->>'paymentStatus') END))`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_order_records_payment_state"`);
  }
}
