/**
 * Client-side list state: search + page window (or "show more" cap).
 *
 * For lists the backend returns whole; keeps a long list from rendering every
 * row. Search appears only past SEARCH_THRESHOLD items.
 *
 * @module shared/hooks
 */
import { useEffect, useMemo, useState } from 'react';

export const CLIENT_LIST_SEARCH_THRESHOLD = 10;
export const CLIENT_LIST_DEFAULT_PAGE_SIZE = 20;

export interface UseClientListResult<T> {
  query: string;
  setQuery: (q: string) => void;
  searchable: boolean;
  filtered: T[];
  /** Paged window. */
  pageItems: T[];
  page: number;
  /** Rows per page, as passed in. */
  pageSize: number;
  pageCount: number;
  setPage: (p: number) => void;
  /** "Show more" window: first `visibleCount` of filtered. */
  visibleItems: T[];
  visibleCount: number;
  showMore: () => void;
  hasMore: boolean;
}

export function useClientList<T>(
  items: readonly T[],
  searchText: (item: T) => string,
  pageSize: number = CLIENT_LIST_DEFAULT_PAGE_SIZE
): UseClientListResult<T> {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [visibleCount, setVisibleCount] = useState(pageSize);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => searchText(i).toLowerCase().includes(q)) : [...items];
    // searchText is expected to be a stable projection of the item.
  }, [items, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  useEffect(() => {
    setPage(0);
    setVisibleCount(pageSize);
  }, [query, pageSize]);
  const safePage = Math.min(page, pageCount - 1);

  return {
    query,
    setQuery,
    searchable: items.length > CLIENT_LIST_SEARCH_THRESHOLD,
    filtered,
    pageItems: filtered.slice(safePage * pageSize, safePage * pageSize + pageSize),
    page: safePage,
    pageSize,
    pageCount,
    setPage,
    visibleItems: filtered.slice(0, visibleCount),
    visibleCount,
    showMore: () => setVisibleCount((c) => c + pageSize),
    hasMore: visibleCount < filtered.length,
  };
}
