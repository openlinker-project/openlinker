/**
 * Opening a parcel by scanning its order number (#4350, ADR-088)
 *
 * With no parcel open, a code that equals exactly one parcel's order reference
 * offers to open it. Several matches narrow the list; none says so. A waybill or
 * tracking number never opens anything: it names a shipment, not a packing task.
 *
 * Only rows the list has loaded can match, so a parcel beyond the list's cap is
 * "not recognised" even though it exists.
 *
 * @module apps/web/src/features/bench/lib
 */
import type { BenchWork } from '../api/bench-work.types';

const PREFIXES = ['OL-', 'ALLEGRO-', 'ERLI-'] as const;
/** A bare digit run this long (but shorter than a full reference) matches by prefix. */
const PREFIX_MIN = 6;
const PREFIX_MAX = 12;

export function normaliseOrderCode(raw: string): string {
  let code = raw.replace(/\s+/g, '').toUpperCase();
  for (const prefix of PREFIXES) {
    if (code.startsWith(prefix)) {
      code = code.slice(prefix.length);
      break;
    }
  }
  return code;
}

export type OpenByScanResult =
  | { readonly kind: 'one'; readonly work: BenchWork; readonly code: string }
  | { readonly kind: 'many'; readonly works: readonly BenchWork[]; readonly code: string }
  | { readonly kind: 'none'; readonly code: string }
  | { readonly kind: 'empty'; readonly code: string };

export function findParcelsByCode(works: readonly BenchWork[], raw: string): OpenByScanResult {
  const code = normaliseOrderCode(raw);
  const raws = raw.trim();
  // Only work a packer can actually pack: not held, cancelled, finished or locked.
  const openable = works.filter(
    (work) => work.state === 'packable' && work.completedAt === null && work.claimable
  );
  if (works.length === 0) return { kind: 'empty', code: raws };

  const exact = openable.filter((work) => normaliseOrderCode(work.orderReference) === code);
  if (exact.length === 1) return { kind: 'one', work: exact[0], code: raws };
  if (exact.length > 1) return { kind: 'many', works: exact, code: raws };

  if (/^\d+$/.test(code) && code.length >= PREFIX_MIN && code.length <= PREFIX_MAX) {
    const byPrefix = openable.filter((work) =>
      normaliseOrderCode(work.orderReference).startsWith(code)
    );
    if (byPrefix.length > 1) return { kind: 'many', works: byPrefix, code: raws };
  }
  return { kind: 'none', code: raws };
}
