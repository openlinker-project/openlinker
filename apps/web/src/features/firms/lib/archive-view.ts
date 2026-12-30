/**
 * Archive View
 *
 * Which archived connections the archive shows and in what order. Pure; the
 * whole archive is already in the browser.
 *
 * @module features/firms/lib
 */
import type { Connection } from '../../connections';
import { fold } from './firm-view';

export const ARCHIVE_SORTS = ['name', 'firm', 'archivedAt', 'createdAt'] as const;
export type ArchiveSortKey = (typeof ARCHIVE_SORTS)[number];
export interface ArchiveSort {
  key: ArchiveSortKey;
  desc: boolean;
}
export const DEFAULT_ARCHIVE_SORT: ArchiveSort = { key: 'archivedAt', desc: true };

/** Connections that belong to no firm. */
export const NO_FIRM = 'none';

export interface ArchiveFilter {
  search: string;
  platformType: string;
  firmId: string;
}

export function readArchiveSort(raw: string | null): ArchiveSort {
  const [key, dir] = (raw ?? '').split(':');
  return (ARCHIVE_SORTS as readonly string[]).includes(key)
    ? { key: key as ArchiveSortKey, desc: dir === 'desc' }
    : DEFAULT_ARCHIVE_SORT;
}

export function archiveRows(
  connections: readonly Connection[],
  { search, platformType, firmId }: ArchiveFilter,
  sort: ArchiveSort,
  firmNames: ReadonlyMap<string, string>
): Connection[] {
  const wanted = fold(search.trim());
  const valueOf = (c: Connection): string | undefined =>
    ({
      name: c.name,
      firm: c.firmId ? firmNames.get(c.firmId) : undefined,
      archivedAt: c.statusChangedAt ?? undefined,
      createdAt: c.createdAt,
    })[sort.key];
  return connections
    .filter(
      (c) =>
        (platformType === '' || c.platformType === platformType) &&
        (firmId === '' || (firmId === NO_FIRM ? !c.firmId : c.firmId === firmId)) &&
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
