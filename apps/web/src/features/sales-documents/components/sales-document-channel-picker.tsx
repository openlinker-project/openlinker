/**
 * SalesDocumentChannelPicker (#4437)
 *
 * The channel list of a rule, built for hundreds of channels: "only these" or "all except these",
 * a name search and a platform filter, select-all over what is shown, the chosen ones on top.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { Select } from '../../../shared/ui/select';
import type { RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentChannel } from '../lib/use-sales-document-connections';
import { ConnectionLogo } from './connection-name';
import { CheckGlyph, CloseGlyph, SearchGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';

const TOOLS_FROM = 7;

export interface SalesDocumentChannelPickerProps {
  channels: readonly SalesDocumentChannel[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  not: boolean;
  onNot: (not: boolean) => void;
  text: RuleCopy;
  /** Channels that never send a tax number, marked in the list. */
  silent?: ReadonlySet<string>;
}

export function SalesDocumentChannelPicker({
  channels,
  value,
  onChange,
  not,
  onNot,
  text,
  silent,
}: SalesDocumentChannelPickerProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const p = copy.composer.channelPicker;
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('');
  const platforms = useMemo(
    () => [...new Set(channels.map((c) => c.connection.platformLabel))],
    [channels]
  );
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const hits = channels.filter(
      (c) =>
        (!platform || c.connection.platformLabel === platform) &&
        (!needle ||
          `${c.connection.name} ${c.connection.platformLabel}`.toLowerCase().includes(needle))
    );
    // The chosen float to the top once, when the list is filtered; not on every tick, or a row jumps away under the pointer.
    return [
      ...hits.filter((c) => value.includes(c.id)),
      ...hits.filter((c) => !value.includes(c.id)),
    ];
  }, [channels, query, platform]);
  const big = channels.length >= TOOLS_FROM;
  const filtered = Boolean(query || platform);
  const shownIds = shown.map((c) => c.id);
  const allShown = shown.length > 0 && shownIds.every((id) => value.includes(id));
  const toggle = (id: string): void =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const nameOf = (id: string): string => channels.find((c) => c.id === id)?.connection.name ?? id;

  return (
    <div className="sd-chpick">
      {big ? (
        <div className="sd-chpick__tools">
          <label className="sd-search">
            <SearchGlyph size={16} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={copy.common.searchByName}
              aria-label={copy.common.searchChannel}
            />
          </label>
          <Select
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            aria-label={p.platform}
          >
            <option value="">{p.anyPlatform}</option>
            {platforms.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
      {big ? (
        <p className="sd-chpick__bar">
          <span>
            {renderRich(
              p.selectedOf,
              { b: (chunk) => <b>{chunk}</b> },
              { count: value.length, total: channels.length }
            )}
          </span>
          <button
            type="button"
            className="sd-link sd-linkbtn"
            onClick={() =>
              onChange(
                allShown
                  ? value.filter((id) => !shownIds.includes(id))
                  : [...new Set([...value, ...shownIds])]
              )
            }
          >
            {allShown
              ? filtered
                ? p.deselectVisible
                : p.deselectAll
              : interpolate(filtered ? p.selectVisible : p.selectAll, { count: shown.length })}
          </button>
          {value.length > 0 ? (
            <button type="button" className="sd-link sd-linkbtn" onClick={() => onChange([])}>
              {copy.common.clear}
            </button>
          ) : null}
        </p>
      ) : null}
      <ul
        className={['sd-chpick__list', not ? 'is-not' : ''].filter(Boolean).join(' ')}
        role="group"
        aria-label={p.groupLabel}
      >
        {shown.map((c) => {
          const on = value.includes(c.id);
          return (
            <li key={c.id}>
              <label
                className={['sd-chrow', on ? 'is-on' : ''].filter(Boolean).join(' ')}
                title={c.connection.platformLabel}
              >
                <input type="checkbox" checked={on} onChange={() => toggle(c.id)} />
                <i className="sd-chrow__box" aria-hidden="true">
                  {not ? <CloseGlyph size={12} /> : <CheckGlyph size={13} />}
                </i>
                <ConnectionLogo connection={c.connection} size={24} off={c.state !== 'active'} />
                <span className="sd-chrow__t">
                  <b>{c.connection.name}</b>
                  {silent?.has(c.id) ? <small>{p.noTaxId}</small> : null}
                </span>
                {c.state === 'disabled' ? (
                  <SalesDocumentTag tone="off">
                    {copy.common.connectionState.disabled}
                  </SalesDocumentTag>
                ) : null}
              </label>
            </li>
          );
        })}
        {shown.length === 0 ? (
          <li className="sd-chpick__none">{interpolate(copy.common.noChannelMatch, { query })}</li>
        ) : null}
      </ul>
      <label className="sd-invert">
        <input type="checkbox" checked={not} onChange={(event) => onNot(event.target.checked)} />
        {p.invert}
      </label>
      {!big && value.length > 0 ? (
        <p className="sd-chpick__sum">
          {interpolate(not ? p.excepted : p.selected, {
            names: text.list(value.map(nameOf), 'comma'),
          })}
        </p>
      ) : null}
    </div>
  );
}
