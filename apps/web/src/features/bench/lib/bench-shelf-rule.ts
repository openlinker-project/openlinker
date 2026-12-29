/**
 * What "I cannot find the product" does at this bench (#4353)
 *
 * `hold` stops the parcel (a stock-shortfall hold); `report` tells the office and
 * lets the packer keep going. The rule belongs to the packing policy, which the
 * product epic exposes later. Until then every bench answers `hold`, the safe
 * reading: a missing product never silently becomes a half-packed box.
 *
 * @module apps/web/src/features/bench/lib
 */
export type BenchShelfRule = 'hold' | 'report';

export const DEFAULT_BENCH_SHELF_RULE: BenchShelfRule = 'hold';

export function useBenchShelfRule(): BenchShelfRule {
  return DEFAULT_BENCH_SHELF_RULE;
}
