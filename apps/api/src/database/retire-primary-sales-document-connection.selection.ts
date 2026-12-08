/**
 * Connection selection for the primary-retirement migration (#4488)
 *
 * Lives outside apps/api/src/migrations because TypeORM instantiates every
 * export of every file in that folder as a migration: an exported function
 * there is called with `new` and no arguments, which aborts `migrate` on
 * every install. Frozen with the migration that uses it - the selection is
 * COPIED from `resolveSalesDocumentRoutingFromCandidates`, never imported, so
 * the migration keeps meaning what it meant when it ran.
 *
 * @module apps/api/src/database
 */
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
