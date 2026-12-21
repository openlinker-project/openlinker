/**
 * Buyer messages (#3608): `buyer_message_threads` and
 * `order_records.unreadBuyerMessages`.
 *
 * The table holds thread METADATA only; message bodies are fetched from the
 * channel when a thread is opened (D23). `buyerLabel` and `lastMessagePreview`
 * stay NULL when `OL_STORE_PII=false`.
 *
 * `order_records.unreadBuyerMessages` is a denormalised count written by the
 * buyer-messages service, so the orders list can filter and count orders with a
 * new message without joining another context's table. Default 0, no backfill:
 * no thread exists before this migration.
 *
 * Declared on the ORM entities as well, because the integration harness builds
 * schema by `synchronize`.
 *
 * Generated: 2026-12-14 (synthetic prefix carrying the issue number, per
 * docs/migrations.md rule 3, so it cannot collide with a sibling branch).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBuyerMessageThreads1967000000000 implements MigrationInterface {
  name = 'CreateBuyerMessageThreads1967000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "buyer_message_threads" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "connectionId" uuid NOT NULL,
        "externalThreadId" text NOT NULL,
        "kind" character varying(16) NOT NULL,
        "internalOrderId" text,
        "externalOrderId" text,
        "offerExternalId" text,
        "offerTitle" text,
        "subject" text,
        "buyerLabel" text,
        "lastMessageAt" TIMESTAMP WITH TIME ZONE,
        "lastMessageAuthor" character varying(8),
        "lastMessagePreview" text,
        "unread" boolean NOT NULL DEFAULT false,
        "claimStatus" text,
        "claimReplyDeadlineAt" TIMESTAMP WITH TIME ZONE,
        "closed" boolean NOT NULL DEFAULT false,
        "channelUrl" text,
        "readAt" TIMESTAMP WITH TIME ZONE,
        "readByUserId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_buyer_message_threads" PRIMARY KEY ("id")
      )`
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_buyer_message_threads_external" ON "buyer_message_threads" ("connectionId", "externalThreadId")`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_buyer_message_threads_order" ON "buyer_message_threads" ("internalOrderId")`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_buyer_message_threads_last_message" ON "buyer_message_threads" ("lastMessageAt")`
    );
    // Orphan threads (stored before their order was imported) are linked by
    // channel order id, on every poll and when the order card is opened.
    await queryRunner.query(
      `CREATE INDEX "IDX_buyer_message_threads_external_order" ON "buyer_message_threads" ("connectionId", "externalOrderId")`
    );
    // The inbox `unread` filter and count; partial, so it stays as small as the unread set.
    await queryRunner.query(
      `CREATE INDEX "IDX_buyer_message_threads_unread" ON "buyer_message_threads" ("lastMessageAt") WHERE "unread"`
    );
    await queryRunner.query(
      `ALTER TABLE "order_records" ADD COLUMN "unreadBuyerMessages" integer NOT NULL DEFAULT 0`
    );
    // `?hasUnreadBuyerMessages=true` and the summary count filter the largest
    // table on this column; few orders have an unread message, so the index is tiny.
    await queryRunner.query(
      `CREATE INDEX "IDX_order_records_unreadBuyerMessages" ON "order_records" ("internalOrderId") WHERE "unreadBuyerMessages" > 0`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_order_records_unreadBuyerMessages"`);
    await queryRunner.query(`ALTER TABLE "order_records" DROP COLUMN "unreadBuyerMessages"`);
    await queryRunner.query(`DROP TABLE "buyer_message_threads"`);
  }
}
