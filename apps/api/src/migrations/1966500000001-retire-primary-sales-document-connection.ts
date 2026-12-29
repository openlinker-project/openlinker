/**
 * Turn the primary sales-document connection into a Rest of world default (#4488)
 *
 * Until #4488 an order with no rule and no country default fell back to the
 * connection-configured router: the lone sales-document connection, or the one
 * marked `config.invoicing.isPrimary`. That fallback is retired - such an
 * order now goes to the `'*'` (Rest of world) default or is held. So each
 * install keeps issuing, this migration writes the connection the old router
 * would have picked as the `'*'` default, with the document kind it issues.
 *
 * It is a no-op when a `'*'` default already exists (the operator chose one),
 * when an active `'*'` rule exists (the old evaluator then answered
 * `no-matching-rule` for an unconfigured country and held the order, so the
 * primary was never reached and writing it would start issuing documents
 * those orders never got), or when the old router would not have picked anything (no connection, two
 * without a single primary, a dual-role connection, an open-world kind). The
 * `isPrimary` key stays in config and is no longer read.
 *
 * The selection is COPIED from `resolveSalesDocumentRoutingFromCandidates`
 * rather than imported: a migration must keep meaning what it meant when it
 * ran, whatever the routing code becomes later.
 *
 * `down()` is a no-op: the row is an ordinary `'*'` default an operator may
 * have kept or edited since, and on reverted code it routes the same orders
 * the restored primary fallback would.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

import {
  pickRestOfWorldDefaultFromPrimary,
  type PrimaryRetirementConnectionRow,
} from '../database/retire-primary-sales-document-connection.selection';


export class RetirePrimarySalesDocumentConnection1966500000001 implements MigrationInterface {
  name = 'RetirePrimarySalesDocumentConnection1966500000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1 FROM "sales_document_country_defaults" WHERE "country" = '*'
       UNION ALL
       SELECT 1 FROM "sales_document_rules" WHERE "country" = '*' AND "status" = 'active'
       LIMIT 1`,
    )) as unknown[];
    if (existing.length > 0) {
      return;
    }
    const rows = (await queryRunner.query(
      `SELECT "id", "status", "config", "enabledCapabilities" FROM "connections"`,
    )) as PrimaryRetirementConnectionRow[];
    const pick = pickRestOfWorldDefaultFromPrimary(rows);
    if (pick === null) {
      return;
    }
    await queryRunner.query(
      `INSERT INTO "sales_document_country_defaults" ("country", "document_kind", "connection_id")
       VALUES ('*', $1, $2)`,
      [pick.documentKind, pick.connectionId],
    );
  }

  public async down(): Promise<void> {
    // Deliberately empty - see the module doc comment.
  }
}
