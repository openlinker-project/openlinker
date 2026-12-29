import { describe, expect, it } from 'vitest';
import { CLIENT_SEARCH_THRESHOLD, filterByQuery, matchesQuery, normaliseQuery } from './client-search';

describe('client-search', () => {
  it('should search past ten items', () => {
    expect(CLIENT_SEARCH_THRESHOLD).toBe(10);
  });

  it('should match case-insensitively after trimming the query', () => {
    expect(matchesQuery('Allegro Main', normaliseQuery('  MAIN '))).toBe(true);
    expect(matchesQuery('Allegro Main', normaliseQuery('erli'))).toBe(false);
  });

  it('should return a copy of every item when the query is blank', () => {
    const items = ['a', 'b'];
    const out = filterByQuery(items, '   ', (s) => s);
    expect(out).toEqual(items);
    expect(out).not.toBe(items);
  });

  it('should keep only items whose text contains the query', () => {
    expect(filterByQuery(['Shop 1', 'Shop 12', 'Erli'], 'shop 1', (s) => s)).toEqual(['Shop 1', 'Shop 12']);
  });
});
