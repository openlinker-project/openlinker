/**
 * Automation Channel Scope (#4472)
 *
 * Which sales channels a rule acts on: every channel (including ones added
 * later), or the channels ticked in the list. This replaced the "order comes
 * from" condition, which could name only one channel.
 *
 * Built for a thousand channels, the pack-bench queue way: a search, tabs that
 * split the list into all / ticked / not ticked with their counts, ten rows a
 * page, and one action that ticks or clears every row the search found.
 *
 * @module apps/web/src/features/automation/components
 */
import { useState, type ReactElement } from 'react';
import { Button, SegmentedControl } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import { AutoIcon } from './automation-icons';

const PAGE_SIZE = 10;
/** Below this many channels the list shows whole, with no search, tabs or pages. */
const TOOLS_FROM = 8;

type Tab = 'all' | 'on' | 'off';

export interface AutomationChannelScopeProps {
  channels: readonly Connection[];
  scope: 'all' | 'some';
  channelIds: readonly string[];
  error?: string;
  onScopeChange: (scope: 'all' | 'some') => void;
  onChannelIdsChange: (ids: string[]) => void;
}

export function AutomationChannelScope({
  channels,
  scope,
  channelIds,
  error,
  onScopeChange,
  onChannelIdsChange,
}: AutomationChannelScopeProps): ReactElement {
  const copy = useMessages('automation').composer.channels;
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [page, setPage] = useState(0);
  const picked = new Set(channelIds);
  const tools = channels.length > TOOLS_FROM;

  const needle = query.trim().toLowerCase();
  const found = channels.filter((c) => c.name.toLowerCase().includes(needle));
  const counts = { all: found.length, on: found.filter((c) => picked.has(c.id)).length };
  const inTab = found.filter((c) => (tab === 'all' ? true : tab === 'on' ? picked.has(c.id) : !picked.has(c.id)));
  const pages = Math.max(1, Math.ceil(inTab.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = tools ? inTab.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE) : inTab;

  const toggle = (id: string): void =>
    onChannelIdsChange(picked.has(id) ? channelIds.filter((x) => x !== id) : [...channelIds, id]);
  const setFound = (on: boolean): void => {
    const ids = new Set(inTab.map((c) => c.id));
    onChannelIdsChange(on ? [...new Set([...channelIds, ...ids])] : channelIds.filter((id) => !ids.has(id)));
  };
  const allFoundOn = inTab.length > 0 && inTab.every((c) => picked.has(c.id));

  return (
    <div className="auto-sent__body auto-channel-scope" data-testid="automation-channel-scope">
      <SegmentedControl<'all' | 'some'>
        aria-label={copy.label}
        value={scope}
        onChange={onScopeChange}
        options={[
          { value: 'all', label: copy.all },
          { value: 'some', label: copy.some },
        ]}
      />
      {scope === 'all' ? (
        <small className="auto-fine">{copy.allHint}</small>
      ) : (
        <>
          <small className="auto-fine">
            {interpolate(copy.someHint, { n: channelIds.length, total: channels.length })}
          </small>
          {tools ? (
            <div className="auto-scope-tools">
              <label className="auto-pick__search">
                <AutoIcon.Search size={15} />
                <input
                  type="search"
                  placeholder={copy.search}
                  aria-label={copy.search}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <div className="auto-tabs" role="tablist" aria-label={copy.label}>
                {(
                  [
                    ['all', copy.tabAll, counts.all],
                    ['on', copy.tabOn, counts.on],
                    ['off', copy.tabOff, counts.all - counts.on],
                  ] as const
                ).map(([value, label, n]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={tab === value}
                    className={tab === value ? 'auto-tab is-on' : 'auto-tab'}
                    onClick={() => {
                      setTab(value);
                      setPage(0);
                    }}
                  >
                    {label} <span>{n}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <ul className="auto-scope-list">
            {shown.map((c) => (
              <li key={c.id}>
                <label className={picked.has(c.id) ? 'auto-scope-row is-on' : 'auto-scope-row'} data-testid={`automation-channel-${c.id}`}>
                  <input
                    type="checkbox"
                    checked={picked.has(c.id)}
                    onChange={() => toggle(c.id)}
                    aria-label={interpolate(copy.pickOne, { name: c.name })}
                  />
                  <span className="auto-scope-row__name">{c.name}</span>
                  {c.platformType.toLowerCase() !== c.name.toLowerCase() ? (
                    <span className="auto-scope-row__meta">{c.platformType}</span>
                  ) : null}
                </label>
              </li>
            ))}
            {shown.length === 0 ? <li className="auto-pick__empty">{copy.noMatch}</li> : null}
          </ul>
          {tools ? (
            <div className="auto-scope-foot">
              <Button tone="ghost" className="auto-link" onClick={() => setFound(!allFoundOn)} disabled={inTab.length === 0}>
                {interpolate(allFoundOn ? copy.clearFound : copy.pickFound, { n: inTab.length })}
              </Button>
              {pages > 1 ? (
                <div className="auto-pager" aria-label={copy.pages}>
                  <Button tone="ghost" className="auto-icon-btn" disabled={current === 0} onClick={() => setPage(current - 1)} aria-label={copy.prev}>
                    <AutoIcon.Back size={14} />
                  </Button>
                  <span>{interpolate(copy.page, { n: current + 1, total: pages })}</span>
                  <Button tone="ghost" className="auto-icon-btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} aria-label={copy.next}>
                    <AutoIcon.Chevron size={14} />
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <small className="auto-err" role="alert">
              {error}
            </small>
          ) : null}
        </>
      )}
    </div>
  );
}
