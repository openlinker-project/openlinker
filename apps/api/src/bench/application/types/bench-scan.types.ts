/**
 * Bench scan classification types (#4340, ADR-088 D11)
 *
 * @module apps/api/src/bench/application/types
 */
export const BenchScanKindValues = ['waybill', 'unknown'] as const;
export type BenchScanKind = (typeof BenchScanKindValues)[number];
