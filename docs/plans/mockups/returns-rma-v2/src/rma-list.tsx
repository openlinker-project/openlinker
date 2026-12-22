// SCRATCH - untracked. Returns list: what to do next, by when, and what happens after the deadline.
import { useState, type ReactElement } from 'react';
import { Button, Input, Select } from '@openlinker/ui';

import { CHANNELS, LIST, TABS, type ListRow } from './rma-data';
import type { Go } from './rma-shared';
import { NewPin, PageHead, Thumb } from './rma-shared';

type ListState = 'list' | 'list-empty' | 'list-loading' | 'list-error' | 'list-selected';

export function ReturnsList({ state, go }: { state: ListState; go: Go }): ReactElement {
  const [tab, setTab] = useState<string>('todo');
  const [q, setQ] = useState('');
  const [channel, setChannel] = useState('');
  const [picked, setPicked] = useState<Record<string, boolean>>(state === 'list-selected' ? { 'A-4471-Z1': true, 'E-2291-Z1': true } : {});
  const empty = state === 'list-empty';
  const ready = state === 'list' || state === 'list-selected';
  const needle = q.trim().toLocaleLowerCase('pl');
  const rows = LIST.filter((r) => r.tab === tab)
    .filter((r) => !channel || r.channel === channel)
    .filter((r) => !needle || `${r.id} ${r.product} ${r.buyer}`.toLocaleLowerCase('pl').includes(needle));
  const count = Object.values(picked).filter(Boolean).length;
  const allOn = rows.length > 0 && rows.every((r) => picked[r.id]);
  return (
    <div className="rv">
      <PageHead
        title="Zwroty i reklamacje"
        actions={<>
          <Button tone="secondary" onClick={() => go('create')}>Nowy zwrot</Button>
          <Button tone="primary" onClick={() => go('receive-scan')}>Przyjmij paczki</Button>
        </>}
      />
      <div className="rv-listbar">
        <nav className="rv-tabs" aria-label="Zwroty według stanu">
          {TABS.map((t) => (
            <button key={t.value} type="button" className="rv-tab" aria-pressed={tab === t.value} onClick={() => setTab(t.value)}>
              {t.label}
              {ready || empty ? <span className="rv-tab__n" data-alert={t.value === 'dispute' || undefined}>{empty && t.value === 'todo' ? 0 : t.count}</span> : null}
            </button>
          ))}
          <NewPin n={12} />
        </nav>
        <nav className="rv-more" aria-label="Ustawienia zwrotów">
          <button type="button" className="rv-link rv-link--quiet" onClick={() => go('rules')}>Reguły</button>
          <button type="button" className="rv-link rv-link--quiet" onClick={() => go('report')}>Raport powodów</button>
          <NewPin n={14} />
        </nav>
      </div>

      {ready && (
        <div className="rv-card rv-card--flush">
          {count > 0 ? (
            <div className="rv-bulk" role="toolbar" aria-label="Zaznaczone zwroty">
              <b>Zaznaczono {count}</b>
              <Button tone="primary" onClick={() => setPicked({})}>Zwróć pieniądze ({count})</Button>
              <Button tone="ghost">Eksport CSV</Button>
              <NewPin n={12} />
              <button type="button" className="rv-link rv-link--quiet" onClick={() => setPicked({})}>Odznacz</button>
            </div>
          ) : (
            <div className="rv-filters">
              <Input type="search" aria-label="Szukaj zwrotu" placeholder="Numer, klient albo produkt" value={q} onChange={(e) => setQ(e.target.value)} />
              <Select aria-label="Kanał" value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="">Wszystkie kanały</option>
                {CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </div>
          )}
          {rows.length > 0 ? (
            <table className="rv-table">
              <caption className="sr-only">Zwroty</caption>
              <thead>
                <tr>
                  <th className="rv-check-col"><input type="checkbox" aria-label="Zaznacz wszystkie" checked={allOn} onChange={(e) => setPicked(e.target.checked ? Object.fromEntries(rows.map((r) => [r.id, true])) : {})} /></th>
                  <th>Zwrot</th><th className="rv-hide-md">Kanał</th><th>Co zrobić</th><th className="rv-num rv-hide-sm">Kwota</th><th className="rv-num">Termin</th>
                </tr>
              </thead>
              <tbody>{rows.map((r) => <Row key={r.id} r={r} go={go} on={!!picked[r.id]} toggle={(v) => setPicked({ ...picked, [r.id]: v })} />)}</tbody>
            </table>
          ) : <p className="rv-noresult">Brak wyników.</p>}
        </div>
      )}
      {state === 'list-loading' && (
        <div className="rv-card rv-card--flush" aria-busy="true" aria-label="Wczytywanie zwrotów">
          {[0, 1, 2, 3].map((i) => <div key={i} className="rv-skel-row"><i /><span><b /><b /></span><b /><b /></div>)}
        </div>
      )}
      {state === 'list-error' && (
        <div className="rv-card rv-state rv-state--error">
          <h2>Nie udało się wczytać zwrotów</h2>
          <Button tone="secondary" onClick={() => go('list')}>Spróbuj ponownie</Button>
        </div>
      )}
      {empty && (
        <div className="rv-card rv-state">
          <h2>Brak zwrotów do zrobienia</h2>
        </div>
      )}
    </div>
  );
}

function Row({ r, go, on, toggle }: { r: ListRow; go: Go; on: boolean; toggle: (v: boolean) => void }): ReactElement {
  const open = (): void => go(r.to ? (r.to as Parameters<Go>[0]) : r.kind === 'Reklamacja' ? 'complaint' : r.tab === 'dispute' ? 'detail-dispute' : 'detail-refund');
  return (
    <tr className="rv-row" data-on={on || undefined} tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      <td className="rv-check-col" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={`Zaznacz ${r.id}`} checked={on} onChange={(e) => toggle(e.target.checked)} />
      </td>
      <td>
        <span className="rv-who">
          <Thumb src={r.img} />
          <span className="rv-who__text">
            <b>{r.product}{r.more ? <span className="rv-muted"> +{r.more}</span> : null}</b>
            <small><span className="rv-mono">#{r.id}</span>{r.buyer ? <span>{r.buyer}</span> : null}{r.kind === 'Reklamacja' ? <span>reklamacja</span> : null}</small>
          </span>
        </span>
      </td>
      <td className="rv-hide-md rv-muted">{r.channel}</td>
      <td><span className={`rv-next rv-next--${r.nextTone}`}>{r.next}</span></td>
      <td className="rv-num rv-strong rv-hide-sm">{r.amount}</td>
      <td className={`rv-num rv-when rv-when--${r.dueTone}`}>
        {r.due || <span className="rv-muted">bez terminu</span>}
        {r.after ? <small className="rv-after">{r.after}{r.id === 'A-4471-Z1' ? <> <NewPin n={10} /></> : null}</small> : null}
      </td>
    </tr>
  );
}
