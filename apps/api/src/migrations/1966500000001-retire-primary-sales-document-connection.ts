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
 * It is a no-op when a `'*'` default already exists (the operator chose one)
 * or when the old router would not have picked anything (no connection, two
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

/** One `connections` row, as this migration reads it. */
export interface PrimaryRetirementConnectionRow {
  readonly id: string;
  readonly status: string;
  readonly config: unknown;
  readonly enabledCapabilities: unknown;
}

export interface RestOfWorldDefaultPick {
  readonly connectionId: string;
  readonly documentKind: 'invoice' | 'fiscal-receipt';
}

const REQUIRED_CAPABILITY = { invoice: 'Invoicing', 'fiscal-receipt': 'Fiscalization' } as const;

interface Candidate {
  readonly connectionId: string;
  readonly documentKind: string;
  readonly isPrimary: boolean;
  readonly capabilities: readonly string[];
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function toCandidates(row: PrimaryRetirementConnectionRow): Candidate[] {
  const capabilities = Array.isArray(row.enabledCapabilities)
    ? row.enabledCapabilities.filter((c): c is string => typeof c === 'string')
    : [];
  if (
    row.status !== 'active' ||
    (!capabilities.includes('Invoicing') && !capabilities.includes('Fiscalization'))
  ) {
    return [];
  }
  const config = record(row.config);
  const invoicing = record(config.invoicing);
  const rawKind = record(config.salesDocument).documentKind;
  if (typeof rawKind !== 'string' || rawKind.trim().length === 0) {
    return [];
  }
  const isPrimary = invoicing.isPrimary === true || invoicing.isPrimary === 'true';
  const kinds = rawKind === 'both' ? ['invoice', 'fiscal-receipt'] : [rawKind];
  return kinds.map((documentKind) => ({ connectionId: row.id, documentKind, isPrimary, capabilities }));
}

/**
 * The connection the retired router would have picked for an order with no
 * rule and no country default, or `null` when it would have held the order.
 */
export function pickRestOfWorldDefaultFromPrimary(
  rows: readonly PrimaryRetirementConnectionRow[],
): RestOfWorldDefaultPick | null {
  const eligible = rows.flatMap(toCandidates);
  const primaries = eligible.filter((candidate) => candidate.isPrimary);
  const selected =
    eligible.length === 1 ? eligible[0] : primaries.length === 1 ? primaries[0] : undefined;
  if (selected === undefined) {
    return null;
  }
  const kind = selected.documentKind;
  if (kind !== 'invoice' && kind !== 'fiscal-receipt') {
    return null;
  }
  if (!selected.capabilities.includes(REQUIRED_CAPABILITY[kind])) {
    return null;
  }
  return { connectionId: selected.connectionId, documentKind: kind };
}

export class RetirePrimarySalesDocumentConnection1966500000001 implements MigrationInterface {
  name = 'RetirePrimarySalesDocumentConnection1966500000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1 FROM "sales_document_country_defaults" WHERE "country" = '*' LIMIT 1`,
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
