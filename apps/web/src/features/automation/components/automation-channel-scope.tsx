/**
 * Automation Channel Scope (#4472)
 *
 * Which sales channels a rule acts on: every channel (including ones added
 * later), or the channels ticked in the table. This replaced the "order comes
 * from" condition, which could name only one channel.
 *
 * Search appears once the list is long (more than ten channels); the table
 * virtualizes past sixty rows and turns into cards on a phone.
 *
 * @module apps/web/src/features/automation/components
 */
import { useState, type ReactElement } from 'react';
import { CheckboxCell, DataTable, Input, SegmentedControl, type DataTableColumn } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';

const SEARCH_FROM = 10;
const VIRTUALIZE_FROM = 60;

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
  const needle = query.trim().toLowerCase();
  const shown = channels.filter((c) => c.name.toLowerCase().includes(needle));
  const picked = new Set(channelIds);

  const toggle = (id: string): void =>
    onChannelIdsChange(picked.has(id) ? channelIds.filter((x) => x !== id) : [...channelIds, id]);
  const allShown = shown.length > 0 && shown.every((c) => picked.has(c.id));
  const someShown = shown.some((c) => picked.has(c.id));
  const toggleShown = (): void => {
    const ids = new Set(shown.map((c) => c.id));
    onChannelIdsChange(
      allShown ? channelIds.filter((id) => !ids.has(id)) : [...new Set([...channelIds, ...ids])],
    );
  };
  const box = (c: Connection): ReactElement => (
    <CheckboxCell
      state={picked.has(c.id) ? 'all' : 'none'}
      onToggle={() => toggle(c.id)}
      ariaLabel={interpolate(copy.pickOne, { name: c.name })}
    />
  );
  const columns: DataTableColumn<Connection>[] = [
    {
      id: 'pick',
      width: '48px',
      header: (
        <CheckboxCell
          state={allShown ? 'all' : someShown ? 'some' : 'none'}
          onToggle={toggleShown}
          ariaLabel={copy.pickVisible}
        />
      ),
      cell: box,
    },
    { id: 'name', header: copy.colChannel, cell: (c) => c.name },
  ];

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
          {channels.length > SEARCH_FROM ? (
            <Input
              aria-label={copy.search}
              placeholder={copy.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          <DataTable<Connection>
            columns={columns}
            rows={shown}
            rowKey={(c) => c.id}
            rowTestId={(c) => `automation-channel-${c.id}`}
            virtualize={shown.length > VIRTUALIZE_FROM}
            containerHeight={shown.length > VIRTUALIZE_FROM ? 420 : undefined}
            cardView={{ title: (c) => c.name, select: box }}
          />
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
