/**
 * ScopeSwitch
 *
 * All channels or one: the switch at the top of the market page and the order check. Built for a
 * 3PL with a hundred channels, so past eight it gains a search field.
 *
 * @module features/sales-documents/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { SalesDocumentConnectionRef } from '../lib/connection-mark';
import { ConnectionLogo } from './connection-name';
import { ChevronGlyph, SearchGlyph } from './sales-document-glyphs';

const SEARCH_FROM = 9;

export interface ScopeSwitchChannel {
  id: string;
  connection: SalesDocumentConnectionRef;
}

export interface ScopeSwitchProps {
  channels: readonly ScopeSwitchChannel[];
  /** The chosen channel id; `null` is all channels. */
  scope: string | null;
  onScope: (connectionId: string | null) => void;
}

export function ScopeSwitch({ channels, scope, onScope }: ScopeSwitchProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const searchable = channels.length >= SEARCH_FROM;
  const needle = query.trim().toLowerCase();
  const shown = channels.filter(({ connection }) =>
    `${connection.name} ${connection.platformLabel}`.toLowerCase().includes(needle)
  );
  const chosen = scope ? channels.find((c) => c.id === scope) : undefined;

  const close = (refocus: boolean): void => {
    setOpen(false);
    setQuery('');
    if (refocus) trigger.current?.focus();
  };
  const choose = (id: string | null): void => {
    onScope(id);
    close(false);
  };

  useEffect(() => {
    if (!open) return undefined;
    if (searchable && !window.matchMedia?.('(pointer: coarse)').matches) search.current?.focus();
    box.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
        trigger.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (!box.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, searchable]);

  return (
    <div className="sd-scope" ref={box}>
      <span className="sd-scope__lab">{copy.scopeSwitch.label}</span>
      <button
        ref={trigger}
        type="button"
        className="sd-scope__btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <ConnectionLogo connection={chosen?.connection ?? null} size={20} />
        <b>{chosen ? chosen.connection.name : copy.common.allChannels}</b>
        {chosen ? null : <small>{channels.length}</small>}
        <ChevronGlyph size={14} />
      </button>
      <div
        className={['sd-scope__pop', open ? 'is-open' : ''].filter(Boolean).join(' ')}
        role="dialog"
        aria-label={copy.scopeSwitch.dialog}
        inert={!open}
      >
        {searchable ? (
          <label className="sd-search">
            <SearchGlyph size={16} />
            <input
              ref={search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={copy.common.searchByName}
              aria-label={copy.common.searchChannel}
            />
          </label>
        ) : null}
        <ul>
          <li>
            <button
              type="button"
              className="sd-scope__opt"
              aria-current={scope === null ? 'true' : undefined}
              onClick={() => choose(null)}
            >
              <ConnectionLogo connection={null} size={20} />
              <b>{copy.common.allChannels}</b>
            </button>
          </li>
          {shown.map(({ id, connection }) => (
            <li key={id}>
              <button
                type="button"
                className="sd-scope__opt"
                aria-current={scope === id ? 'true' : undefined}
                title={connection.platformLabel}
                onClick={() => choose(id)}
              >
                <ConnectionLogo connection={connection} size={20} />
                <b>{connection.name}</b>
              </button>
            </li>
          ))}
          {shown.length === 0 ? (
            <li className="sd-chpick__none">{interpolate(copy.common.noChannelMatch, { query })}</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
