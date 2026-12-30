/**
 * Emails the seller writes to a buyer from an order (#4735).
 *
 * The primary key is the client's request id and has no default. `recipient`,
 * `subject` and `text` are personal data: NULL when `OL_STORE_PII=false`, and
 * cleared by the buyer data retention passes. No foreign keys, like
 * `document_email_deliveries`.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBuyerOrderEmails1968486000000 implements MigrationInterface {
  name = 'CreateBuyerOrderEmails1968486000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "buyer_order_emails" (
        "id" uuid NOT NULL,
        "internalOrderId" text NOT NULL,
        "connectionId" uuid NOT NULL,
        "mailboxId" text NOT NULL,
        "status" character varying(16) NOT NULL,
        "recipient" text,
        "subject" text,
        "text" text,
        "sentByUserId" text NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_buyer_order_emails" PRIMARY KEY ("id")
      )`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_buyer_order_emails_order_created" ON "buyer_order_emails" ("internalOrderId", "createdAt")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "buyer_order_emails"`);
  }
}
