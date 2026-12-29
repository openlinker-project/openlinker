/**
 * Add Invoice Record Provider Task Ref Migration (#4624)
 *
 * One nullable text column on `invoice_records`: the provider's task reference
 * for an attempt left `in-doubt` while an asynchronous provider (inFakt) was
 * still creating the document. With it core asks the provider what became of
 * the task instead of sending the document again, which would create a second
 * fiscal document.
 *
 * No backfill: older in-doubt rows carry the reference only in their log line
 * and stay for manual reconciliation, as before. No index: the recovery sweep
 * reads it only on the connection's few `failed` / `in-doubt` rows.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddInvoiceRecordProviderTaskRef1968462500000 implements MigrationInterface {
  name = 'AddInvoiceRecordProviderTaskRef1968462500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "invoice_records" ADD COLUMN IF NOT EXISTS "providerTaskRef" text`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "invoice_records" DROP COLUMN IF EXISTS "providerTaskRef"`);
  }
}
