/**
 * Pile
 *
 * Many accounts of one platform lie on one another; a click lists them.
 *
 * @module features/sales-spaces/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Input, Popover, PopoverContent, PopoverTrigger } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import { fold } from '../lib/sales-space-view';
import { cx, PlatformMark } from './bits';

const SEARCH_FROM = 9;

export interface PileRow {
  id: string;
  platformType: string;
  name: string;
  note: string;
  on?: boolean;
  go: () => void;
}
interface PileProps {
  title: string;
  rows: readonly PileRow[];
  className?: string;
  /** The `data-*` marks the map measures its lines by. */
  data: Record<string, string>;
  children: ReactNode;
}

export function Pile({ title, rows, className, data, children }: PileProps): ReactElement {
  const { map } = useMessages('sales-spaces');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wanted = fold(query.trim());
  const hits = rows.filter((row) => fold(row.name).includes(wanted));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cx('m-node m-pile', className)}
          aria-label={interpolate(map.showAll, { title })}
          {...data}
        >
          {children}
          <i className="m-count" aria-hidden="true">
            {rows.length}
            <span className="c-chev" />
          </i>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={10} className="r-pop p-pop" aria-label={title}>
        <b>{title}</b>
        {rows.length >= SEARCH_FROM && (
          <Input
            type="search"
            aria-label={map.search}
            placeholder={map.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        <ul>
          {hits.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={cx(row.on && 'is-on')}
                aria-current={row.on || undefined}
                onClick={() => {
                  setOpen(false);
                  row.go();
                }}
              >
                <PlatformMark platformType={row.platformType} />
                <span>
                  <b>{row.name}</b>
                  <small>{row.note}</small>
                </span>
              </button>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="p-none">{interpolate(map.noMatch, { q: query })}</li>
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
