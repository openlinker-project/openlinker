/**
 * products.list-config tests (#4559): the bundles page keeps its own saved
 * views, and an old products view that still carries `bundles` loads cleanly.
 */
import { describe, expect, it } from 'vitest';
import { PRODUCTS_PAGE_KEYS, PRODUCTS_STORED_QUERY } from './products.list-config';

describe('products saved-views config', () => {
  it('should give the bundles scope its own page key', () => {
    expect(PRODUCTS_PAGE_KEYS.products).toBe('products');
    expect(PRODUCTS_PAGE_KEYS.bundles).toBe('bundles');
  });

  it('should drop an old bundles filter from a stored view, keeping the rest', () => {
    expect(PRODUCTS_STORED_QUERY.decode('stock=out&bundles=only')).toBe('stock=out');
    expect(PRODUCTS_STORED_QUERY.decode('bundles=true')).toBe('');
    expect(PRODUCTS_STORED_QUERY.decode('stock=low')).toBe('stock=low');
    expect(PRODUCTS_STORED_QUERY.encode('stock=low')).toBe('stock=low');
  });
});
