/**
 * Last row (#4437, round 11)
 *
 * A country's last row from the stored country default (#4507): one row per country, or none, which
 * routes as "jak pozostałe kraje". A row this build cannot read holds, as the server reads it.
 *
 * @module features/sales-documents/lib
 */
import type { SalesDocumentMarketRow } from '../api/sales-document-markets.types';
import type { SalesDocumentCountryDefault } from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';

export type SalesDocumentLastRowValue =
  | { mode: 'document'; kind: ConcreteDocumentKind; connectionId: string }
  | { mode: 'inherit' }
  | { mode: 'hold' };

/** A document the rest of the world gives; `null` is a hold there. */
export interface SalesDocumentLastRowDocument {
  kind: ConcreteDocumentKind;
  connectionId: string;
}

export function lastRowOf(rows: readonly SalesDocumentCountryDefault[]): SalesDocumentLastRowValue {
  const row = rows[0];
  if (!row) return { mode: 'inherit' };
  const mode = row.mode ?? 'document';
  if (mode === 'document') {
    return row.documentKind && row.connectionId
      ? { mode: 'document', kind: row.documentKind, connectionId: row.connectionId }
      : { mode: 'hold' };
  }
  return mode === 'inherit' ? { mode: 'inherit' } : { mode: 'hold' };
}

/** What the rest of the world gives; `null` is a hold there (or nothing set, which holds too). */
export function worldDocumentOf(
  rows: readonly SalesDocumentCountryDefault[]
): SalesDocumentLastRowDocument | null {
  const row = lastRowOf(rows);
  return row.mode === 'document' ? { kind: row.kind, connectionId: row.connectionId } : null;
}

/** The country's last row as the markets snapshot reports it; no row is "jak pozostałe kraje". */
export function lastRowOfMarket(m: SalesDocumentMarketRow | undefined): SalesDocumentLastRowValue {
  const mode =
    m?.lastRowMode ??
    (m?.receiptDefaultConnectionId || m?.invoiceDefaultConnectionId ? 'document' : 'inherit');
  if (mode !== 'document') return { mode };
  if (m?.receiptDefaultConnectionId)
    return { mode, kind: 'fiscal-receipt', connectionId: m.receiptDefaultConnectionId };
  if (m?.invoiceDefaultConnectionId)
    return { mode, kind: 'invoice', connectionId: m.invoiceDefaultConnectionId };
  return { mode: 'hold' };
}
