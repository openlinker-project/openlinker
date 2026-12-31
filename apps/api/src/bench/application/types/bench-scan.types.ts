/**
 * Bench scan classification types (#4340, ADR-088 D11)
 *
 * @module apps/api/src/bench/application/types
 */
export const BenchScanKindValues = ['waybill', 'product', 'other-sales-space', 'unknown'] as const;
export type BenchScanKind = (typeof BenchScanKindValues)[number];

/**
 * What an unrecognised scan is. `productName` is set only for `product` (the catalogue's own name for the
 * variant the code belongs to) and is `null` for every other kind, and for a product the catalogue has no name for.
 */
export interface BenchScanClassification {
  readonly kind: BenchScanKind;
  readonly productName: string | null;
}
