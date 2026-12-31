import { describe, expect, it } from 'vitest';
import type { Connection } from '../../connections';
import { archiveRows, readArchiveSort, DEFAULT_ARCHIVE_SORT, NO_SALES_SPACE } from './archive-view';

const row = (name: string, more: Partial<Connection> = {}): Connection =>
  ({
    id: name,
    name,
    platformType: 'erli',
    createdAt: '2026-01-01',
    salesSpaceId: 'f1',
    ...more,
  }) as Connection;
const all = { search: '', platformType: '', salesSpaceId: '' };
const names = new Map([
  ['f1', 'Alfa'],
  ['f2', 'Beta'],
]);
const list = [
  row('old'),
  row('first', { statusChangedAt: '2026-02-01', salesSpaceId: 'f2' }),
  row('last', { statusChangedAt: '2026-03-01', salesSpaceId: null, platformType: 'dpd' }),
];
const show = (...args: Parameters<typeof archiveRows>): string[] =>
  archiveRows(...args).map((c) => c.name);

describe('archiveRows', () => {
  it('should keep an unknown archive date last in both directions', () => {
    expect(show(list, all, DEFAULT_ARCHIVE_SORT, names)).toEqual(['last', 'first', 'old']);
    expect(show(list, all, { key: 'archivedAt', desc: false }, names)).toEqual([
      'first',
      'last',
      'old',
    ]);
  });

  it('should sort by the name of the sales space', () => {
    expect(show(list, all, { key: 'sales-space', desc: true }, names)).toEqual([
      'first',
      'old',
      'last',
    ]);
  });

  it('should narrow by sales space, by no sales space, by platform and by text', () => {
    const sort = DEFAULT_ARCHIVE_SORT;
    expect(show(list, { ...all, salesSpaceId: 'f1' }, sort, names)).toEqual(['old']);
    expect(show(list, { ...all, salesSpaceId: NO_SALES_SPACE }, sort, names)).toEqual(['last']);
    expect(show(list, { ...all, platformType: 'dpd' }, sort, names)).toEqual(['last']);
    expect(show(list, { ...all, search: 'FIR' }, sort, names)).toEqual(['first']);
  });

  it('should fall back to the newest on top for an unknown sort', () => {
    expect(readArchiveSort('nope:asc')).toEqual(DEFAULT_ARCHIVE_SORT);
    expect(readArchiveSort('name:desc')).toEqual({ key: 'name', desc: true });
  });
});
