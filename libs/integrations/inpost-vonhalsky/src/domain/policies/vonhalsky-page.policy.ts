/**
 * InPost Von Halsky Page Policy
 *
 * Reads one page of a list without letting one odd record lose the rest.
 * Orders and offers arrive under `data`; returns, refunds and claims under
 * `items`. A skipped record is reported, never hidden: a feed must decide what
 * to do about it before it moves its cursor.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import { VonHalskyUnreadableAnswerException } from '../exceptions/vonhalsky-unreadable-answer.exception';
import { maskVonHalskyText } from './vonhalsky-error-body.policy';

export interface VonHalskySkippedRecord {
  readonly index: number;
  /** The record's own id, when it had a readable one. */
  readonly id: string | null;
  readonly reason: string;
}

export interface VonHalskyRecords<T> {
  readonly records: readonly T[];
  readonly skipped: readonly VonHalskySkippedRecord[];
}

function readRows(body: unknown): unknown[] {
  if (typeof body === 'object' && body !== null) {
    const { data, items } = body as { data?: unknown; items?: unknown };
    if (Array.isArray(data)) {
      return data;
    }
    if (Array.isArray(items)) {
      return items;
    }
  }
  // An unreadable page must not read as an empty one: a feed would conclude
  // that nothing happened and move on.
  throw new VonHalskyUnreadableAnswerException('the list has neither "data" nor "items"');
}

function readId(row: unknown): string | null {
  const id = typeof row === 'object' && row !== null ? (row as { id?: unknown }).id : null;
  return typeof id === 'string' ? id : null;
}

/** Maps every row on its own. `map` throws to refuse a row. */
export function mapVonHalskyRecords<T>(body: unknown, map: (row: unknown) => T): VonHalskyRecords<T> {
  const records: T[] = [];
  const skipped: VonHalskySkippedRecord[] = [];
  readRows(body).forEach((row, index) => {
    try {
      records.push(map(row));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      skipped.push({ index, id: readId(row), reason: maskVonHalskyText(reason) });
    }
  });
  return { records, skipped };
}

/** `page.total`, or null when InPost did not send a usable one. */
export function readVonHalskyPageTotal(body: unknown): number | null {
  const page = typeof body === 'object' && body !== null ? (body as { page?: unknown }).page : null;
  const total = typeof page === 'object' && page !== null ? (page as { total?: unknown }).total : null;
  return typeof total === 'number' && Number.isInteger(total) && total >= 0 ? total : null;
}
