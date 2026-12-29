import { describe, expect, it } from 'vitest';
import { readChannelScope, scopeAsOff, splitOff, withChannelScope } from './channel-scope';

describe('channel scope (#4472)', () => {
  it('should read a list, an older single id, and no condition as every channel', () => {
    expect(readChannelScope([{ field: 'sourceConnection', op: 'in', value: ['a', 'b'] }])).toEqual(['a', 'b']);
    expect(readChannelScope([{ field: 'sourceConnection', op: 'eq', value: 'a' }])).toEqual(['a']);
    expect(readChannelScope([{ field: 'orderCountry', op: 'eq', value: 'PL' }])).toBeNull();
  });

  it('should replace the channel condition and keep the others', () => {
    const country = { field: 'orderCountry', op: 'eq', value: 'PL' };
    const before = [country, { field: 'sourceConnection', op: 'eq', value: 'a' }];
    expect(withChannelScope(before, ['b'])).toEqual([country, { field: 'sourceConnection', op: 'in', value: ['b'] }]);
    expect(withChannelScope(before, null)).toEqual([country]);
  });

  it('should round-trip a channel switched off through the table senders', () => {
    const table = scopeAsOff({ a: 'mb-1' }, ['a'], ['a', 'b']);
    expect(table).toEqual({ a: 'mb-1', b: 'none' });
    expect(splitOff(table, ['a', 'b'])).toEqual({ senders: { a: 'mb-1' }, scope: ['a'] });
    expect(splitOff({ a: 'mb-1' }, ['a', 'b'])).toEqual({ senders: { a: 'mb-1' }, scope: null });
    // A fixed list that names every channel stays a list, so a channel added later is not swept in.
    expect(splitOff({ a: 'mb-1' }, ['a', 'b'], true)).toEqual({ senders: { a: 'mb-1' }, scope: ['a', 'b'] });
  });
});
