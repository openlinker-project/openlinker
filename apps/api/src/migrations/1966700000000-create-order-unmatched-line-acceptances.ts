/**
 * Create `order_unmatched_line_acceptances` (#4461)
 *
 * One row per order line an operator chose to process without a catalogue
 * product. While the row exists, ingestion accepts the line as an unmatched
 * one (the #4280 path) instead of holding the order as `awaiting_mapping`.
 *
 * No FK to `order_records`: an indexed reference by value, the
 * `order_cancellation_signals` precedent. The composite primary key is the
 * one-decision-per-line rule and serves the only read (by order).
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrderUnmatchedLineAcceptances1966700000000 implements MigrationInterface {
  name = 'CreateOrderUnmatchedLineAcceptances1966700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "order_unmatched_line_acceptances" (
        "internalOrderId" text NOT NULL,
        "lineId" text NOT NULL,
        "taxRate" text,
        "acceptedByUserId" uuid,
        "acceptedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_order_unmatched_line_acceptances" PRIMARY KEY ("internalOrderId", "lineId")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "order_unmatched_line_acceptances"`);
  }
}
