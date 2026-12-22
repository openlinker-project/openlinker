/**
 * Returns List View (#4624 E7)
 *
 * The returns list from the RMA v2 mockup: four tabs that partition the
 * returns (to do, in dispute, on the way, closed), a search and a channel
 * filter, one row per return saying what to do next and by when, and a bulk
 * bar for refunding or exporting the ticked rows.
 *
 * Tab, search, channel and page live in the URL, so a filtered list survives
 * a reload and can be shared.
 *
 * @module apps/web/src/features/returns/components/list
 */
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, Select } from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import { formatAmount } from '../../../../shared/format/format-amount';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { useToast } from '../../../../shared/ui/toast-provider';
import { useConnectionsQuery } from '../../../connections';
import { useReturnsQuery } from '../../hooks/use-returns-query';
import { RETURN_LIST_TAB_VALUES, type ReturnListItem, type ReturnListTab } from '../../api/returns.types';
import { daysLeft, deriveListDue, deriveListNext, type ListNext } from '../../lib/return-list-row';
import { buildCsv, downloadCsv } from '../../lib/returns-csv';
import { Thumb } from '../receive/receive-shared';
import { RecordReturnDialog } from '../record-return-dialog';
import { ReturnsRulesDialog } from './returns-rules-dialog';

const PAGE_SIZE = 50;
/** A due date this many days away or fewer reads as "za N dni" rather than a date. */
const RELATIVE_DAYS = 7;

export function ReturnsListView({ canWrite }: { canWrite: boolean }): ReactElement {
  const copy = useMessages('returns').rmaList;
  const plural = usePlural();
  const navigate = useNavigate();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = (RETURN_LIST_TAB_VALUES as readonly string[]).includes(params.get('tab') ?? '')
    ? (params.get('tab') as ReturnListTab)
    : 'todo';
  const q = params.get('q') ?? '';
  const channel = params.get('channel') ?? '';
  const offset = Number(params.get('offset') ?? 0) || 0;
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

  const set = (key: string, value: string): void => {
    const next = new URLSearchParams(params);
    if (value === '' || (key === 'tab' && value === 'todo')) next.delete(key);
    else next.set(key, value);
    if (key !== 'offset') next.delete('offset');
    setParams(next, { replace: true });
    setPicked({});
  };

  const list = useReturnsQuery(
    { tab, ...(q.trim() ? { search: q.trim() } : {}), ...(channel ? { sourceConnectionId: channel } : {}) },
    { limit: PAGE_SIZE, offset },
    true,
    true
  );
  const connections = useConnectionsQuery();
  const channelName = (id: string): string => connections.data?.find((c) => c.id === id)?.name ?? '';
  const channels = (connections.data ?? []).filter((c) => c.enabledCapabilities.includes('OrderSource'));

  const rows = list.data?.items ?? [];
  const counts = list.data?.tabCounts ?? null;
  const total = list.data?.total ?? 0;
  const ready = list.isSuccess;
  const filtered = q.trim() !== '' || channel !== '';
  const empty = ready && rows.length === 0 && !filtered && tab === 'todo';
  const chosen = rows.filter((r) => picked[r.id]);
  const allOn = rows.length > 0 && rows.every((r) => picked[r.id]);

  const nextText = (next: ListNext): string =>
    next.kind === 'finish-receiving'
      ? interpolate(copy.next['finish-receiving'], { n: next.count ?? 0 })
      : copy.next[next.kind];
  const dueText = (at: string): string => {
    const days = daysLeft(at);
    if (days === 0) return copy.due.today;
    return days <= RELATIVE_DAYS ? plural(days, copy.due.inDays, { n: days }) : formatDayMonth(at);
  };

  async function refundSelected(): Promise<void> {
    const owed = chosen.filter((r) => deriveListNext(r).kind === 'refund' && r.summary?.amount !== null && r.summary?.amount !== undefined);
    setRefunding(true);
    let done = 0;
    for (const row of owed) {
      try {
        await api.returns.confirmRefund(row.id, {
          amount: (row.summary?.amount ?? 0).toFixed(2),
          currency: row.summary?.currency ?? 'PLN',
          reason: 'withdrawal',
        });
        done += 1;
      } catch {
        // Counted below as not refunded; the row keeps its "refund" step.
      }
    }
    setRefunding(false);
    setPicked({});
    void queryClient.invalidateQueries({ queryKey: ['returns'] });
    showToast({
      tone: done === chosen.length ? 'success' : 'warning',
      description: interpolate(copy.bulk.result, { done, total: chosen.length }),
    });
  }

  function exportSelected(): void {
    const header = [copy.csv.number, copy.csv.product, copy.csv.buyer, copy.csv.channel, copy.csv.next, copy.csv.amount, copy.csv.currency, copy.csv.due];
    const body = chosen.map((r) => {
      const due = deriveListDue(r);
      return [
        r.summary?.number ?? r.id,
        r.summary?.product ?? null,
        r.summary?.buyer ?? null,
        channelName(r.sourceConnectionId),
        nextText(deriveListNext(r)),
        r.summary?.amount ?? null,
        r.summary?.currency ?? null,
        due ? due.at.slice(0, 10) : null,
      ];
    });
    downloadCsv(buildCsv(header, body), copy.csv.filename);
  }

  return (
    <div className="rv">
      <header className="rv-head">
        <div className="rv-head__text">
          <h1>{copy.title}</h1>
        </div>
        <div className="rv-head__actions">
          {canWrite ? <Button tone="secondary" onClick={() => setCreating(true)}>{copy.newReturn}</Button> : null}
          <Button tone="primary" onClick={() => void navigate('/returns/receive')}>{copy.receive}</Button>
        </div>
      </header>
      <div className="rv-listbar">
        <nav className="rv-tabs" aria-label={copy.tabsLabel}>
          {RETURN_LIST_TAB_VALUES.map((t) => (
            <button key={t} type="button" className="rv-tab" aria-pressed={tab === t} onClick={() => set('tab', t)}>
              {copy.tabs[t]}
              {counts ? <span className="rv-tab__n" data-alert={(t === 'dispute' && counts.dispute > 0) || undefined}>{counts[t]}</span> : null}
            </button>
          ))}
        </nav>
        <nav className="rv-more" aria-label={copy.moreLabel}>
          <button type="button" className="rv-link rv-link--quiet" onClick={() => setRulesOpen(true)}>{copy.rules}</button>
          <Link className="rv-link rv-link--quiet" to="/returns/report">{copy.report}</Link>
        </nav>
      </div>

      {ready && !empty && (
        <div className="rv-card rv-card--flush">
          {chosen.length > 0 ? (
            <div className="rv-bulk" role="toolbar" aria-label={copy.bulk.label}>
              <b>{interpolate(copy.bulk.selected, { n: chosen.length })}</b>
              {canWrite ? (
                <Button tone="primary" disabled={refunding} onClick={() => void refundSelected()}>
                  {interpolate(copy.bulk.refund, { n: chosen.length })}
                </Button>
              ) : null}
              <Button tone="ghost" onClick={exportSelected}>{copy.bulk.csv}</Button>
              <button type="button" className="rv-link rv-link--quiet" onClick={() => setPicked({})}>{copy.bulk.clear}</button>
            </div>
          ) : (
            <div className="rv-filters">
              <Input type="search" aria-label={copy.searchLabel} placeholder={copy.searchPlaceholder} defaultValue={q}
                onChange={(e) => set('q', e.target.value)} />
              <Select aria-label={copy.channelLabel} value={channel} onChange={(e) => set('channel', e.target.value)}>
                <option value="">{copy.allChannels}</option>
                {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
          )}
          {rows.length > 0 ? (
            <table className="rv-table">
              <caption className="sr-only">{copy.caption}</caption>
              <thead>
                <tr>
                  <th className="rv-check-col">
                    <input type="checkbox" aria-label={copy.selectAll} checked={allOn}
                      onChange={(e) => setPicked(e.target.checked ? Object.fromEntries(rows.map((r) => [r.id, true])) : {})} />
                  </th>
                  <th>{copy.col.return}</th><th className="rv-hide-md">{copy.col.channel}</th><th>{copy.col.next}</th>
                  <th className="rv-num rv-hide-sm">{copy.col.amount}</th><th className="rv-num">{copy.col.due}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Row key={r.id} r={r} on={!!picked[r.id]} channel={channelName(r.sourceConnectionId)}
                    nextText={nextText} dueText={dueText}
                    toggle={(v) => setPicked({ ...picked, [r.id]: v })}
                    open={() => void navigate(`/returns/${encodeURIComponent(r.id)}`)} />
                ))}
              </tbody>
            </table>
          ) : <p className="rv-noresult">{copy.noResult}</p>}
          {total > PAGE_SIZE ? (
            <div className="rv-pager">
              <Button tone="ghost" disabled={offset === 0} onClick={() => set('offset', String(Math.max(0, offset - PAGE_SIZE)))}>{copy.prev}</Button>
              <span className="rv-muted">{interpolate(copy.range, { from: offset + 1, to: Math.min(offset + PAGE_SIZE, total), total })}</span>
              <Button tone="ghost" disabled={offset + PAGE_SIZE >= total} onClick={() => set('offset', String(offset + PAGE_SIZE))}>{copy.next2}</Button>
            </div>
          ) : null}
        </div>
      )}
      {list.isPending && (
        <div className="rv-card rv-card--flush" aria-busy="true" aria-label={copy.loading}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="rv-skel-row"><i /><span><b /><b /></span><b /><b /></div>)}
        </div>
      )}
      {list.isError && (
        <div className="rv-card rv-state rv-state--error">
          <h2>{copy.errorTitle}</h2>
          <Button tone="secondary" onClick={() => void list.refetch()}>{copy.retry}</Button>
        </div>
      )}
      {empty && (
        <div className="rv-card rv-state">
          <h2>{copy.emptyTitle}</h2>
        </div>
      )}
      <ReturnsRulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} canWrite={canWrite} />
      {canWrite ? (
        <RecordReturnDialog open={creating} onOpenChange={setCreating}
          onRecorded={(id) => { setCreating(false); void queryClient.invalidateQueries({ queryKey: ['returns'] }); void navigate(`/returns/${encodeURIComponent(id)}`); }} />
      ) : null}
    </div>
  );
}

function Row({ r, on, channel, toggle, open, nextText, dueText }: {
  r: ReturnListItem;
  on: boolean;
  channel: string;
  toggle: (v: boolean) => void;
  open: () => void;
  nextText: (next: ListNext) => string;
  dueText: (at: string) => string;
}): ReactElement {
  const copy = useMessages('returns').rmaList;
  const next = deriveListNext(r);
  const due = deriveListDue(r);
  const s = r.summary;
  // A channel's own reference may already carry the '#' the row prints.
  const number = (s?.number ?? r.id).replace(/^#/, '');
  return (
    <tr className="rv-row" data-on={on || undefined} tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      <td className="rv-check-col" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={interpolate(copy.selectRow, { id: number })} checked={on} onChange={(e) => toggle(e.target.checked)} />
      </td>
      <td>
        <span className="rv-who">
          <Thumb src={s?.imageUrl ?? null} />
          <span className="rv-who__text">
            <b>{s?.product ?? copy.noProduct}{s && s.more > 0 ? <span className="rv-muted"> +{s.more}</span> : null}</b>
            <small>
              <span className="rv-mono">#{number}</span>
              {s?.buyer ? <span>{s.buyer}</span> : null}
              {r.kind === 'complaint' ? <span>{copy.complaintMark}</span> : null}
            </small>
          </span>
        </span>
      </td>
      <td className="rv-hide-md rv-muted">{channel}</td>
      <td><span className={`rv-next rv-next--${next.tone}`}>{nextText(next)}</span></td>
      <td className="rv-num rv-strong rv-hide-sm">{s?.amount !== null && s?.amount !== undefined ? formatAmount(s.amount, s.currency ?? 'PLN') : ''}</td>
      <td className={`rv-num rv-when rv-when--${due?.tone ?? 'normal'}`}>
        {due ? dueText(due.at) : <span className="rv-muted">{copy.due.none}</span>}
        {due?.after === 'deemed-accepted' ? <small className="rv-after">{copy.due.afterAccepted}</small> : null}
      </td>
    </tr>
  );
}
