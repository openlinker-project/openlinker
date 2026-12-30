/**
 * Archive View
 *
 * Which archived connections the archive shows and in what order. Pure; the
 * whole archive is already in the browser.
 *
 * @module features/sales-spaces/lib
 */
import type { Connection } from '../../connections';
import { fold } from './sales-space-view';

export const ARCHIVE_SORTS = ['name', 'sales-space', 'archivedAt', 'createdAt'] as const;
export type ArchiveSortKey = (typeof ARCHIVE_SORTS)[number];
export interface ArchiveSort {
  key: ArchiveSortKey;
  desc: boolean;
}
export const DEFAULT_ARCHIVE_SORT: ArchiveSort = { key: 'archivedAt', desc: true };

/** Connections that belong to no sales space. */
export const NO_SALES_SPACE = 'none';

export interface ArchiveFilter {
  search: string;
  platformType: string;
  salesSpaceId: string;
}

export function readArchiveSort(raw: string | null): ArchiveSort {
  const [key, dir] = (raw ?? '').split(':');
  return (ARCHIVE_SORTS as readonly string[]).includes(key)
    ? { key: key as ArchiveSortKey, desc: dir === 'desc' }
    : DEFAULT_ARCHIVE_SORT;
}

export function archiveRows(
  connections: readonly Connection[],
  { search, platformType, salesSpaceId }: ArchiveFilter,
  sort: ArchiveSort,
  salesSpaceNames: ReadonlyMap<string, string>
): Connection[] {
  const wanted = fold(search.trim());
  const valueOf = (c: Connection): string | undefined =>
    ({
      name: c.name,
      'sales-space': c.salesSpaceId ? salesSpaceNames.get(c.salesSpaceId) : undefined,
      archivedAt: c.statusChangedAt ?? undefined,
      createdAt: c.createdAt,
    })[sort.key];
  return connections
    .filter(
      (c) =>
        (platformType === '' || c.platformType === platformType) &&
        (salesSpaceId === '' ||
          (salesSpaceId === NO_SALES_SPACE ? !c.salesSpaceId : c.salesSpaceId === salesSpaceId)) &&
        fold(`${c.name} ${c.id} ${c.platformType}`).includes(wanted)
    )
    .sort((a, b) => {
      const [x, y] = [valueOf(a), valueOf(b)];
      // What was never recorded stands last whichever way the list is sorted.
      if (x === undefined || y === undefined) {
        return Number(x === undefined) - Number(y === undefined) || a.name.localeCompare(b.name);
      }
      return x.localeCompare(y) * (sort.desc ? -1 : 1) || a.name.localeCompare(b.name);
    });
}
