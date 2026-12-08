/**
 * Client list controls: search box and prev/next pager for `useClientList`.
 * Copy reuses the shared `ui` bundle (overflowList + pagination).
 *
 * @module shared/ui
 */
import type { ReactElement } from 'react';
import type { UseClientListResult } from '../hooks/use-client-list';
import { useMessages } from '../i18n/use-messages';
import { interpolate } from '../i18n/interpolate';
import { Button } from './button';
import { Input } from './input';
import { ListPagination } from './list-pagination';

export function ClientListSearch<T>({
  list,
  total,
}: {
  list: UseClientListResult<T>;
  total: number;
}): ReactElement | null {
  const copy = useMessages('ui').overflowList;
  if (!list.searchable) return null;
  return (
    <div className="client-list-search">
      <div className="list-search">
        <span className="list-search__glyph" aria-hidden="true">
          ⌕
        </span>
        <Input
          type="search"
          value={list.query}
          placeholder={copy.search}
          aria-label={copy.search}
          onChange={(e) => list.setQuery(e.target.value)}
        />
      </div>
      {list.query ? (
        <span className="client-list-search__count">
          {interpolate(copy.showing, { shown: list.filtered.length, total })}
        </span>
      ) : null}
    </div>
  );
}

export function ClientListNoMatches<T>({
  list,
}: {
  list: UseClientListResult<T>;
}): ReactElement | null {
  const copy = useMessages('ui').overflowList;
  if (!list.searchable || list.filtered.length > 0) return null;
  return <p className="overflow-list__empty">{copy.noMatches}</p>;
}

/** The app's one pager (`ListPagination`), driven by a client-side list. */
export function ClientListPager<T>({
  list,
}: {
  list: UseClientListResult<T>;
}): ReactElement | null {
  if (list.pageCount <= 1) return null;
  return (
    <ListPagination
      variant="quiet"
      className="client-list-pager"
      offset={list.page * list.pageSize}
      limit={list.pageSize}
      rowCount={list.pageItems.length}
      total={list.filtered.length}
      totalState="known"
      showTotalLoader={false}
      onOffsetChange={(next) => list.setPage(Math.floor(next / list.pageSize))}
    />
  );
}

export function ClientListShowMore<T>({
  list,
  label,
}: {
  list: UseClientListResult<T>;
  label: string;
}): ReactElement | null {
  if (!list.hasMore) return null;
  return (
    <Button type="button" className="button--sm" onClick={list.showMore}>
      {label}
    </Button>
  );
}
