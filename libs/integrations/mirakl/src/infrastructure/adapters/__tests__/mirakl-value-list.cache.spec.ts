/**
 * Mirakl Value List Cache: unit tests (#4616)
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters
 */
import { BoundedTtlCache } from '../mirakl-value-list.cache';

describe('BoundedTtlCache', () => {
  it('should drop the least recently used entry when full', () => {
    const cache = new BoundedTtlCache<number>(2, 1000);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a');
    cache.set('c', 3);

    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe(3);
    expect(cache.size).toBe(2);
  });

  it('should forget an entry older than the TTL', () => {
    let now = 0;
    const cache = new BoundedTtlCache<number>(5, 100, () => now);
    cache.set('a', 1);
    now = 101;

    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(0);
  });
});
