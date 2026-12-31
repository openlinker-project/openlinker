/**
 * Groups the price queue by the shop change that caused it (#3152)
 *
 * Rows of one shop change need not arrive next to each other: `detectedAt` is
 * pinned at first detection, so a channel mapped later sorts elsewhere. A group
 * therefore takes the place of its first row and collects the rest.
 *
 * @module apps/web/src/features/price-changes/lib
 */
import type { PriceChangeItem } from '../api/price-changes.types';

export interface PriceChangeGroup {
  key: string;
  items: PriceChangeItem[];
}

export function groupPriceChanges(items: readonly PriceChangeItem[]): PriceChangeGroup[] {
  const groups = new Map<string, PriceChangeGroup>();
  for (const item of items) {
    const key = [
      item.productVariantId,
      item.sourceConnectionId,
      item.sourceOldAmount,
      item.sourceNewAmount,
    ].join(':');
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key, items: [item] });
  }
  return [...groups.values()];
}

export type PriceChangeRowState =
  | 'row-ignored'
  | 'row-publishing'
  | 'row-blocked'
  | 'row-needs-refresh'
  | 'row-pending';

/** The one place a row's state is decided; only `row-pending` can be published. */
export function rowStateFor(item: PriceChangeItem): PriceChangeRowState {
  if (item.resolvedAt) return 'row-ignored';
  if (item.publishing) return 'row-publishing';
  if (item.blockReason) return 'row-blocked';
  if (item.needsRefresh) return 'row-needs-refresh';
  return 'row-pending';
}
