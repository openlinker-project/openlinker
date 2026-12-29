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
  /** The chosen channel id; `null` is every channel, `SCOPE_NO_CHANNEL` the orders with none. */
  scope: string | null;
  onScope: (connectionId: string | null) => void;
  /** Offers "No channel" (orders added by hand or from an unknown channel) as the last option. */
  none?: boolean;
}

/** The scope of the orders with no channel; never a connection id, which is a UUID. */
export const SCOPE_NO_CHANNEL = 'none';

export function ScopeSwitch({ channels, scope, onScope, none = false }: ScopeSwitchProps): ReactElement {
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
        <b>
          {chosen
            ? chosen.connection.name
            : scope === SCOPE_NO_CHANNEL
              ? copy.common.unknownSource
              : copy.common.everyChannel}
        </b>
        {chosen || scope === SCOPE_NO_CHANNEL ? null : <small>{channels.length}</small>}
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
              <b>{copy.common.everyChannel}</b>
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
          {none && !query ? (
            <li>
              <button
                type="button"
                className="sd-scope__opt"
                aria-current={scope === SCOPE_NO_CHANNEL ? 'true' : undefined}
                onClick={() => choose(SCOPE_NO_CHANNEL)}
              >
                <ConnectionLogo connection={null} size={20} />
                <b>{copy.common.unknownSource}</b>
                <small>{copy.scopeSwitch.noneHint}</small>
              </button>
            </li>
          ) : null}
          {shown.length === 0 ? (
            <li className="sd-chpick__none">{interpolate(copy.common.noChannelMatch, { query })}</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
