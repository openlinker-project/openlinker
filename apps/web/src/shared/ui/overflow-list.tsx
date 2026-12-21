/**
 * Overflow list primitives
 *
 * An unbounded list (one chip per connection, offer or mapping) must never be
 * rendered whole: past a handful of items it pushes the real content off the
 * screen. Two shapes cover every case:
 *
 * - `OverflowChips`: inline, first `limit` items, then a `+N more` trigger that
 *   opens the full list in a popover (portal, so a table cell cannot clip it).
 * - `CollapsibleList`: an `Accordion` (a button with `aria-expanded` over an
 *   `inert` body, animated open and close) with a count in the header, for
 *   sections that have room but should not start expanded. Unlike the native
 *   `<details>` it replaced, browser find-in-page does not reach a closed
 *   section; the search box below covers long lists.
 *
 * Both show a search box once the list passes `CLIENT_SEARCH_THRESHOLD` items, so a
 * tenant with 80 connections can still find one.
 *
 * @module shared/ui
 */
import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Accordion, Input, Popover, PopoverContent, PopoverTrigger } from '@openlinker/ui';
import { useMessages } from '../i18n/use-messages';
import { interpolate } from '../i18n/interpolate';
import { CLIENT_SEARCH_THRESHOLD, filterByQuery } from '../lib/client-search';

/** Past this many items a list gets a search box. */
export const DEFAULT_CHIP_LIMIT = 3;

export interface OverflowItem {
  /** Stable key. */
  key: string;
  /** Text the search box matches against. */
  searchText: string;
  node: ReactNode;
}

function useFiltered(items: readonly OverflowItem[], query: string): OverflowItem[] {
  return useMemo(() => filterByQuery(items, query, (i) => i.searchText), [items, query]);
}

export type OverflowLayout = 'wrap' | 'stack';

function SearchableBody({
  items,
  className,
  layout = 'wrap',
  alwaysSearchable = false,
}: {
  items: readonly OverflowItem[];
  className?: string;
  layout?: OverflowLayout;
  alwaysSearchable?: boolean;
}): ReactElement {
  const copy = useMessages('ui').overflowList;
  const [query, setQuery] = useState('');
  const filtered = useFiltered(items, query);
  const searchable = alwaysSearchable || items.length > CLIENT_SEARCH_THRESHOLD;
  return (
    <div className="overflow-list__body">
      {searchable ? (
        <div className="overflow-list__search">
          <div className="list-search">
            <span className="list-search__glyph" aria-hidden="true">
              ⌕
            </span>
            <Input
              type="search"
              value={query}
              placeholder={copy.search}
              aria-label={copy.search}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <span className="overflow-list__count">
            {interpolate(copy.showing, { shown: filtered.length, total: items.length })}
          </span>
        </div>
      ) : null}
      {filtered.length === 0 ? (
        <p className="overflow-list__empty">{copy.noMatches}</p>
      ) : (
        <ul
          className={['overflow-list__items', `overflow-list__items--${layout}`, className]
            .filter(Boolean)
            .join(' ')}
        >
          {filtered.map((i) => (
            <li key={i.key} className="overflow-list__item">
              {i.node}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface OverflowChipsProps {
  items: readonly OverflowItem[];
  limit?: number;
  className?: string;
}

export function OverflowChips({
  items,
  limit = DEFAULT_CHIP_LIMIT,
  className,
}: OverflowChipsProps): ReactElement {
  const copy = useMessages('ui').overflowList;
  const visible = items.slice(0, limit);
  const hidden = items.length - visible.length;
  return (
    <div className={['overflow-chips', className].filter(Boolean).join(' ')}>
      {visible.map((i) => (
        <span key={i.key} className="overflow-chips__item">
          {i.node}
        </span>
      ))}
      {hidden > 0 ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="overflow-chips__more"
              aria-label={interpolate(copy.moreAria, { total: items.length })}
            >
              {interpolate(copy.more, { count: hidden })}
            </button>
          </PopoverTrigger>
          <PopoverContent className="overflow-list__popover" align="start">
            <SearchableBody items={items} layout="stack" />
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

export interface CollapsibleListProps {
  title: ReactNode;
  items: readonly OverflowItem[];
  defaultOpen?: boolean;
  className?: string;
  itemsClassName?: string;
  /** 'stack' lays rows out full width, one per line (incident-style lists). */
  layout?: OverflowLayout;
  /** Show the search box at any length, for a section the reader opens to look something up. */
  alwaysSearchable?: boolean;
}

export function CollapsibleList({
  title,
  items,
  defaultOpen = false,
  className,
  itemsClassName,
  layout = 'stack',
  alwaysSearchable,
}: CollapsibleListProps): ReactElement {
  return (
    <Accordion title={title} count={items.length} defaultOpen={defaultOpen} className={className}>
      <SearchableBody
        items={items}
        className={itemsClassName}
        layout={layout}
        alwaysSearchable={alwaysSearchable}
      />
    </Accordion>
  );
}
