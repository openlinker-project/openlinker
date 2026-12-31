/**
 * Add Return Refund Payment Migration (#4695)
 *
 * Three additive, nullable columns on `returns`:
 *
 *   - `refundProviderId`: the source's id of the refund that OpenLinker sent for
 *     this return. A return recorded in OpenLinker is unknown to the source, so
 *     this id is the only way to ask about its payment.
 *   - `refundPaymentRetryRef` and `refundPaymentRetryAt`: the declined payment
 *     that was retried last. They make each decline retried at most once.
 *
 * No backfill: NULL means "not known", and nothing older can be known. No index:
 * the columns are read and written by the id of the return.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReturnRefundPayment1968504695000 implements MigrationInterface {
  name = 'AddReturnRefundPayment1968504695000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "returns"
         ADD COLUMN IF NOT EXISTS "refundProviderId" text,
         ADD COLUMN IF NOT EXISTS "refundPaymentRetryRef" text,
         ADD COLUMN IF NOT EXISTS "refundPaymentRetryAt" TIMESTAMP WITH TIME ZONE`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "returns"
         DROP COLUMN IF EXISTS "refundPaymentRetryAt",
         DROP COLUMN IF EXISTS "refundPaymentRetryRef",
         DROP COLUMN IF EXISTS "refundProviderId"`
    );
  }
}
