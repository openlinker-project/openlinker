import { describe, expect, it } from 'vitest';
import { arrangeHelpEntries, pathBelongsTo, type HelpEntryMeta } from './help-guides';

const entry = (id: string, area: HelpEntryMeta['area'], paths: string[], text = id): HelpEntryMeta => ({
  id,
  area,
  for: paths,
  searchText: text,
});

const entries = [
  entry('gifts-list', 'orders', ['/orders']),
  entry('gifts-detail', 'orders', ['/orders/']),
  entry('bundles', 'products', ['/products/bundles'], 'Jak działają zestawy'),
  entry('stock', 'stock', ['/inventory/movements']),
  entry('report', 'analytics', ['/analytics/gifts']),
];

const ids = (list: readonly HelpEntryMeta[]): string[] => list.map((e) => e.id);

describe('pathBelongsTo', () => {
  it('should match a path and its sub-paths but not a sibling sharing the prefix', () => {
    expect(pathBelongsTo('/orders', '/orders')).toBe(true);
    expect(pathBelongsTo('/orders/ol_order_1', '/orders')).toBe(true);
    expect(pathBelongsTo('/orders-archive', '/orders')).toBe(false);
  });

  it('should match only paths below a prefix ending in a slash', () => {
    expect(pathBelongsTo('/orders', '/orders/')).toBe(false);
    expect(pathBelongsTo('/orders/ol_order_1', '/orders/')).toBe(true);
  });
});

describe('arrangeHelpEntries', () => {
  it('should group every guide by area in the fixed area order when there is no origin page', () => {
    const result = arrangeHelpEntries(entries, '', null);
    expect(result.here).toEqual([]);
    expect(result.groups.map((g) => g.area)).toEqual(['orders', 'products', 'stock', 'analytics']);
    expect(ids(result.groups[0]?.entries ?? [])).toEqual(['gifts-list', 'gifts-detail']);
  });

  it('should put the guides for the origin page first and leave them out of their area', () => {
    const result = arrangeHelpEntries(entries, '', '/orders/ol_order_1');
    expect(ids(result.here)).toEqual(['gifts-list', 'gifts-detail']);
    expect(result.groups.map((g) => g.area)).toEqual(['products', 'stock', 'analytics']);
  });

  it('should list only the list guide when the origin is the orders list', () => {
    const result = arrangeHelpEntries(entries, '', '/orders');
    expect(ids(result.here)).toEqual(['gifts-list']);
    expect(ids(result.groups[0]?.entries ?? [])).toEqual(['gifts-detail']);
  });

  it('should put the bundles guide first from the bundles list and a bundle page, not from the products list (#4559)', () => {
    expect(ids(arrangeHelpEntries(entries, '', '/products/bundles').here)).toEqual(['bundles']);
    expect(ids(arrangeHelpEntries(entries, '', '/products/bundles/v-1').here)).toEqual(['bundles']);
    expect(arrangeHelpEntries(entries, '', '/products').here).toEqual([]);
  });

  it('should show nothing first when the origin page has no guide', () => {
    expect(arrangeHelpEntries(entries, '', '/settings').here).toEqual([]);
  });

  it('should filter by the query before ordering', () => {
    const result = arrangeHelpEntries(entries, '  ZESTAWY ', '/orders');
    expect(result.here).toEqual([]);
    expect(result.groups.map((g) => ids(g.entries))).toEqual([['bundles']]);
  });
});
