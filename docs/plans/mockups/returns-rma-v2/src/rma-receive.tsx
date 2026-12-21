// SCRATCH - untracked. Receiving a parcel: one parcel, every step on one screen, the current one lit.
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Button, Input, Switch, Textarea } from '@openlinker/ui';

import { CONDITIONS, DEFECT, DRILL, FATES, KIND_LABEL, MUG, PARCELS, SHIRT_M, SURPLUS, UNITS, type Parcel, type Unit } from './rma-data';
import { Choice, NewPin, Thumb, type Go } from './rma-shared';
import { OverDone, type OverDoneState } from './rma-over';
import { ParcelSummary, SUMMARY } from './rma-summary';

type RcvState = 'receive-scan' | 'receive-item' | 'receive-complaint' | 'receive-exchange' | 'receive-qty' | 'receive-over' | OverDoneState | 'receive-done' | 'receive-unknown' | 'receive-closed' | 'receive-closed-add' | 'receive-closed-back' | 'receive-closed-hold';
type Cond = (typeof CONDITIONS)[number]['value'];
type Fate = (typeof FATES)[number]['value'];
type Defect = (typeof DEFECT)[number]['value'];

const FATE_LABEL = Object.fromEntries(FATES.map((f) => [f.value, f.label])) as Record<Fate, string>;

export function Receive({ state, go }: { state: RcvState; go: Go }): ReactElement {
  const parcel = state === 'receive-scan' || state === 'receive-unknown' || state.startsWith('receive-closed') ? null : state === 'receive-done' ? PARCELS[0] : PARCELS.find((p) => p.to === (state.startsWith('receive-over') ? 'receive-qty' : state)) ?? PARCELS[0];
  return (
    <div className="rv rv--receive">
      <Switcher parcel={parcel} go={go} />
      {(state === 'receive-scan' || state.startsWith('receive-closed')) && <ScanStart go={go} closed={state === 'receive-closed' ? 'main' : state.startsWith('receive-closed-') ? (state.slice(15) as 'add' | 'back' | 'hold') : null} />}
      {state === 'receive-unknown' && <Unknown go={go} />}
      {state === 'receive-item' && <Inspect key="item" kind="return" ctx={CONTEXT.return} units={UNITS} go={go} />}
      {state === 'receive-complaint' && <Inspect key="complaint" kind="complaint" ctx={CONTEXT.complaint} units={[DRILL]} go={go} />}
      {state === 'receive-exchange' && <Inspect key="exchange" kind="exchange" ctx={CONTEXT.exchange} units={[SHIRT_M]} go={go} />}
      {state === 'receive-qty' && <Inspect key="qty" kind="return" ctx={CONTEXT.mug} units={[MUG]} go={go} />}
      {state === 'receive-over' && <Inspect key="over" kind="return" ctx={CONTEXT.mug} units={[MUG]} go={go} startCount={{ [MUG.id]: 3 }} />}
      {state === 'receive-done' && <Done go={go} />}
      {state.startsWith('receive-over-done-') && <OverDone choice={state.slice(18) as 'add' | 'back' | 'hold'} go={go} />}
    </div>
  );
}

/* ---------- parcel switcher: the only thing above the work ---------- */
function Switcher({ parcel, go }: { parcel: Parcel | null; go: Go }): ReactElement {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    search.current?.focus();
    const close = (e: MouseEvent): void => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const idx = parcel ? PARCELS.findIndex((p) => p.id === parcel.id) : -1;
  const list = PARCELS.filter((p) => `${p.id} ${p.title} ${p.buyer}`.toLocaleLowerCase('pl').includes(q.toLocaleLowerCase('pl')));
  const pick = (p: Parcel): void => {
    setOpen(false); setQ('');
    go(p.to as Parameters<Go>[0]);
  };
  const step = (d: number): void => { const n = PARCELS[idx + d]; if (n) pick(n); };
  return (
    <div className="rv-sw" ref={box}>
      <button type="button" className="rv-sw__nav" aria-label="Poprzednia paczka" disabled={idx <= 0} onClick={() => step(-1)}><Chevron dir="left" /></button>
      <button type="button" className="rv-sw__pick" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {parcel
          ? <><span className="rv-mono">#{parcel.id}</span><b>{parcel.title}</b><span className="rv-sw__pos">{idx + 1} z {PARCELS.length}</span></>
          : <><b>Wybierz paczkę</b><span className="rv-sw__pos">{PARCELS.length} czekają</span></>}
        <Chevron dir="down" />
      </button>
      <button type="button" className="rv-sw__nav" aria-label="Następna paczka" disabled={idx >= PARCELS.length - 1} onClick={() => step(1)}><Chevron dir="right" /></button>
      {open && (
        <div className="rv-pop" role="dialog" aria-label="Paczki do przyjęcia">
          <input ref={search} className="rv-pop__search" placeholder="Szukaj po numerze, nazwisku albo produkcie" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) pick(list[0]); }} />
          <ul className="rv-pop__list">
            {list.map((p) => (
              <li key={p.id}>
                <button type="button" className="rv-pop__row" aria-current={p.id === parcel?.id || undefined} onClick={() => pick(p)}>
                  <Thumb src={p.img} size={36} />
                  <span className="rv-pop__text"><b>{p.title}</b><small><span className="rv-mono">#{p.id}</span><span>{p.buyer}</span>{p.kind !== 'return' ? <span>{KIND_LABEL[p.kind].toLowerCase()}</span> : null}</small></span>
                  <span className="rv-pop__note">{p.note}</span>
                </button>
              </li>
            ))}
          </ul>
          {list.length === 0 && <p className="rv-pop__empty">Nic nie pasuje.</p>}
          <button type="button" className="rv-pop__foot" onClick={() => { setOpen(false); go('receive-unknown'); }}>Przyszła paczka, której nie ma na liście</button>
        </div>
      )}
    </div>
  );
}

function Chevron({ dir }: { dir: 'left' | 'right' | 'down' }): ReactElement {
  const d = dir === 'left' ? 'M10 3 5 8l5 5' : dir === 'right' ? 'M6 3l5 5-5 5' : 'M4 6l4 4 4-4';
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

/* ---------- no parcel open ---------- */
function ScanStart({ go, closed }: { go: Go; closed: keyof typeof SUMMARY | null }): ReactElement {
  const s = closed ? SUMMARY[closed] : null;
  const nextP = PARCELS.find((p) => p.id !== s?.id) ?? PARCELS[0];
  return (
    <>
    {s && (
      <section className="rv-closed" role="status">
        <span className="rv-closed__tick" aria-hidden="true"><Tick /></span>
        <p><b>Paczka #{s.id} zamknięta</b><span>{s.closed.join(', ')}</span></p>
        <button type="button" className="rv-link rv-link--quiet" onClick={() => go(closed === 'main' ? 'receive-done' : `receive-over-done-${closed as 'add' | 'back' | 'hold'}`)}>Cofnij</button>
      </section>
    )}
    <section className="rv-card rv-scan">
      <h2>Zeskanuj etykietę paczki</h2>
      <p>Numer przesyłki, kod zwrotu albo EAN produktu.</p>
      <NewPin n={15} />
      <form className="rv-scan__row" onSubmit={(e) => { e.preventDefault(); go('receive-item'); }}>
        <Input aria-label="Kod z etykiety" placeholder="Zeskanuj albo wpisz" autoFocus />
        <Button tone="secondary" type="submit">Otwórz</Button>
      </form>
      {s && (
        <p className="rv-scan__next">
          <span className="rv-muted">Następna z listy:</span>
          <button type="button" className="rv-link" onClick={() => go(nextP.to as Parameters<Go>[0])}><span className="rv-mono">#{nextP.id}</span> {nextP.title}</button>
        </p>
      )}
    </section>
    </>
  );
}

/* ---------- parcel with no return behind it ---------- */
function Unknown({ go }: { go: Go }): ReactElement {
  const [q, setQ] = useState('Mazur');
  const hits = [
    { id: '1090', buyer: 'Jan Mazur', meta: 'Shoper, 3 produkty, 12.12' },
    { id: 'A-3987', buyer: 'Joanna Mazur', meta: 'Allegro, 1 produkt, 02.12' },
  ].filter((h) => q.trim() === '' || h.buyer.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="rv-card rv-scan">
      <h2>Do którego zamówienia należy paczka?</h2>
      <p>Szukaj po nazwisku, e-mailu albo numerze zamówienia.</p>
      <Input aria-label="Nazwisko, e-mail albo numer zamówienia" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="rv-hits">
        {hits.map((h) => (
          <li key={h.id}>
            <span className="rv-mono">#{h.id}</span><b>{h.buyer}</b><span className="rv-muted">{h.meta}</span>
            <Button tone="secondary" onClick={() => go('receive-item')}>Wybierz</Button>
          </li>
        ))}
      </ul>
      <p className="rv-note">Brak zamówienia? <button type="button" className="rv-link" onClick={() => go('receive-scan')}>Zapisz paczkę bez zamówienia</button></p>
    </section>
  );
}

/* ---------- inspecting units: every step on one screen, the current one lit ---------- */
interface Verdict { cond?: Cond; fate?: Fate; defect?: Defect; missing?: boolean }
interface Ctx { buyer: string; channel: string; quote: string; meta: string }
type StepState = 'done' | 'now' | 'later';

const CONTEXT = {
  return: { buyer: 'Anna Kowalska', channel: 'Allegro', quote: 'Koszulka jest za mała, zamówię rozmiar L. Mydła wracają, bo w zestawie było jedno różane, a mam uczulenie.', meta: 'Bez podania przyczyny, 10.12' },
  complaint: { buyer: 'Piotr Zieliński', channel: 'WooCommerce', quote: 'Akumulator po tygodniu przestał trzymać ładowanie, wiertarka gaśnie po minucie. Proszę o naprawę albo wymianę.', meta: 'Reklamacja, 09.12' },
  exchange: { buyer: 'Ola Nowak', channel: 'Shoper', quote: 'Poproszę o wymianę na rozmiar L, M jest za ciasna.', meta: 'Wymiana, 11.12' },
  mug: { buyer: 'Kamil Wrona', channel: 'Erli', quote: 'Kubki są mniejsze, niż wyglądały na zdjęciu.', meta: 'Bez podania przyczyny, 14.12' },
} satisfies Record<string, Ctx>;

function Inspect({ kind, ctx, units, go, startCount = {} }: { kind: 'return' | 'complaint' | 'exchange'; ctx: Ctx; units: Unit[]; go: Go; startCount?: Record<string, number> }): ReactElement {
  const [cur, setCur] = useState(0);
  const [v, setV] = useState<Record<string, Verdict>>({});
  const [counts, setCounts] = useState<Record<string, number>>(startCount);
  const [surplus, setSurplus] = useState<Record<string, (typeof SURPLUS)[number]['value']>>({});
  const [split, setSplit] = useState<Record<string, boolean>>({});
  const [piece, setPiece] = useState(0);
  const [boxOpen, setBoxOpen] = useState(false);
  const unit = units[cur];
  const qty = unit.qty ?? 1;
  const count = counts[unit.id] ?? qty;
  const ordered = unit.ordered ?? qty;
  const extra = Math.max(0, count - qty);
  const setCount = (n: number): void => setCounts({ ...counts, [unit.id]: Math.max(0, n) });
  const isSplit = qty > 1 && !!split[unit.id];
  const key = isSplit ? `${unit.id}#${piece}` : unit.id;
  const mine = v[key] ?? {};
  const set = (p: Partial<Verdict>): void => setV((x) => ({ ...x, [key]: { ...x[key], ...p } }));
  const surplusOk = (u: Unit): boolean => (counts[u.id] ?? u.qty ?? 1) <= (u.qty ?? 1) || !!surplus[u.id];
  const done1 = (a?: Verdict): boolean => !!a && (!!a.missing || (kind === 'complaint' ? !!a.defect : !!a.cond && !!a.fate));
  const ready = (u: Unit): boolean => (u.qty ?? 1) > 1 && split[u.id]
    ? Array.from({ length: counts[u.id] ?? u.qty ?? 1 }, (_, i) => done1(v[`${u.id}#${i}`])).every(Boolean)
    : done1(v[u.id]);
  const checked = units.filter(ready).length;
  const last = cur === units.length - 1;
  const next = (): void => {
    if (isSplit && piece < count - 1) { setPiece(piece + 1); return; }
    if (last) { if (kind === 'return' && units === UNITS) go('receive-done'); else if (startCount[unit.id] && extra > 0) go(`receive-over-done-${surplus[unit.id] ?? 'hold'}`); } else { setCur(cur + 1); setPiece(0); }
  };
  const first = kind === 'complaint' ? !!mine.defect : !!mine.cond;
  const s1: StepState = first ? 'done' : 'now';
  const s2: StepState = !first ? 'later' : kind === 'complaint' ? 'now' : 'done';
  const s3: StepState = !first ? 'later' : 'now';
  const needPhoto = kind === 'complaint' ? mine.defect === 'yes' : mine.cond === 'used' || mine.cond === 'broken';
  const lastPiece = !isSplit || piece >= count - 1;

  return (
    <div className="rv-work">
      <section className="rv-card rv-unit" aria-labelledby="rv-unit-name">
        <div className="rv-ctx">
          <span className="rv-kind">{KIND_LABEL[kind]}</span>
          <span className="rv-kind rv-kind--plain">{ctx.channel}</span>
          <b>{ctx.buyer}</b>
        </div>
        <blockquote className="rv-quote rv-quote--slim">„{ctx.quote}”<cite>{ctx.meta}</cite></blockquote>

        <header className="rv-unit__head">
          <Thumb src={unit.img} size={104} />
          <div className="rv-unit__id">
            <h2 id="rv-unit-name">{unit.name}</h2>
            <p className="rv-codes"><span>EAN <span className="rv-mono">{unit.ean}</span></span><span>SKU <span className="rv-mono">{unit.sku}</span></span></p>
            {qty > 1 ? (
              <div className="rv-qty">
                <span className="rv-stepper">
                  <button type="button" aria-label="Mniej" disabled={count <= 0} onClick={() => setCount(count - 1)}>−</button>
                  <input type="number" inputMode="numeric" min={0} aria-label="Sztuk w paczce" value={count} onChange={(e) => setCount(Number(e.target.value) || 0)} />
                  <button type="button" aria-label="Więcej" onClick={() => setCount(count + 1)}>+</button>
                </span>
                <span>w paczce, zgłoszono {qty}, zamówiono {ordered}</span>
                <Switch checked={!isSplit} onCheckedChange={(on) => { setSplit({ ...split, [unit.id]: !on }); setPiece(0); }} label="Wszystkie w tym samym stanie" />
              </div>
            ) : (
              <div className="rv-qty">
                <span className="rv-qty__box" data-on={!mine.missing || undefined} aria-hidden="true">{mine.missing ? null : <Tick />}</span>
                <span><b>{mine.missing ? 0 : 1}</b> z 1 w paczce</span>
                <button type="button" className="rv-link rv-link--quiet" onClick={() => set({ missing: !mine.missing })}>{mine.missing ? 'Jednak jest' : 'Tego nie ma w paczce'}</button>
              </div>
            )}
            {unit.serial && (
              <label className="rv-serial">
                <span>Numer seryjny</span>
                <Input defaultValue={unit.serial} className="rv-mono" />
                <span className="rv-serial__ok"><Tick />Zgodny ze sprzedanym<NewPin n={5} /></span>
              </label>
            )}
          </div>
        </header>

        {extra > 0 && (
          <div className="rv-surplus" role="group" aria-labelledby="rv-surplus-t">
            <p id="rv-surplus-t" className="rv-surplus__title"><b>{extra} szt. ponad zgłoszenie <NewPin n={1} /> <NewPin n={18} /></b>{count > ordered ? <span>Więcej niż w zamówieniu ({ordered} szt.)</span> : null}</p>
            <Choice name="surplus" label="Co z nadwyżką" hideLegend cols={1} options={SURPLUS.map((o) => (o.value === 'add' && count > ordered ? { ...o, hint: `Zwrot pieniędzy najwyżej za ${ordered} szt., tyle zamówiono` } : o))} value={surplus[unit.id] ?? null} onChange={(x) => setSurplus({ ...surplus, [unit.id]: x })} />
          </div>
        )}
        {mine.missing ? (
          <p className="rv-hint rv-missing">Oznaczone jako brak w paczce.</p>
        ) : kind === 'complaint' ? (
          <ol className="rv-steplist">
            <Step n={1} state={s1} title={<>Czy widać wadę? <NewPin n={8} /></>}>
              <Choice name="defect" label="Czy widać wadę?" hideLegend options={DEFECT} value={mine.defect ?? null} onChange={(d) => set({ defect: d })} cols={1} />
            </Step>
            <Step n={2} state={s2} title="Co widzisz">
              <Textarea aria-label="Co widzisz" rows={3} placeholder="Np. akumulator ładuje się, ale gaśnie po kilku minutach" disabled={s2 === 'later'} />
            </Step>
            <Step n={3} state={s3} title={<>{needPhoto ? 'Zdjęcie wady' : 'Zdjęcie'} <NewPin n={4} /></>} optional={!needPhoto}>
              <PhotoAdd label="Dodaj zdjęcie" disabled={s3 === 'later'} />
            </Step>
          </ol>
        ) : (
          <>
          {isSplit && (
            <div className="rv-pieces" role="tablist" aria-label="Sztuki">
              {Array.from({ length: count }, (_, i) => (
                <button key={i} type="button" role="tab" aria-selected={piece === i} className="rv-piece" data-done={done1(v[`${unit.id}#${i}`]) || undefined} onClick={() => setPiece(i)}>Sztuka {i + 1}</button>
              ))}
            </div>
          )}
          <ol className="rv-steplist" key={key}>
            <Step n={1} state={s1} title={<>W jakim jest stanie? <NewPin n={2} /></>}>
              <Choice name="cond" label="W jakim jest stanie?" hideLegend options={CONDITIONS} value={mine.cond ?? null}
                onChange={(c) => set({ cond: c, fate: CONDITIONS.find((x) => x.value === c)!.fate })} />
            </Step>
            <Step n={2} state={s2} title={<>Co z nim zrobić? <NewPin n={3} /></>} note={mine.cond ? 'Podpowiedź na podstawie stanu.' : undefined}>
              <Choice name="fate" label="Co z nim zrobić?" hideLegend options={FATES} value={mine.fate ?? null} onChange={(f) => set({ fate: f })} disabled={s2 === 'later'} />
            </Step>
            <Step n={3} state={s3} title={<>Zdjęcie <NewPin n={4} /></>} optional={!needPhoto}>
              <PhotoAdd label="Dodaj zdjęcie" disabled={s3 === 'later'} />
            </Step>
          </ol>
          </>
        )}

        <footer className="rv-unit__foot">
          <button type="button" className="rv-link rv-link--quiet">Dodaj notatkę</button>
          <Button tone="primary" disabled={!surplusOk(unit) || (isSplit ? !done1(mine) : !ready(unit))} onClick={next}>{!lastPiece ? 'Następna sztuka' : last ? (kind === 'return' && units === UNITS ? 'Zakończ sprawdzanie' : 'Zamknij paczkę') : 'Następny produkt'}</Button>
        </footer>

        <form className="rv-dock" onSubmit={(e) => e.preventDefault()}>
          <label htmlFor="rv-dock-input">Zeskanuj kolejny produkt</label>
          <div className="rv-dock__row">
            <Input id="rv-dock-input" placeholder="Zeskanuj albo wpisz EAN" />
            <button type="button" className="rv-link">Potwierdź ręcznie</button>
          </div>
        </form>
      </section>

      <aside className="rv-card rv-box" aria-label="Zawartość paczki" data-open={boxOpen || undefined}>
        <header className="rv-box__head">
          <h2>Paczka</h2>
          <span className="rv-box__count"><b>{checked}</b> z {units.length} sprawdzone</span>
          <button type="button" className="rv-box__toggle rv-link rv-link--quiet" aria-expanded={boxOpen} onClick={() => setBoxOpen(!boxOpen)}>{boxOpen ? 'Zwiń' : 'Pokaż'}</button>
        </header>
        <div className="rv-segs" aria-hidden="true">{units.map((u) => <i key={u.id} data-on={ready(u) || undefined} />)}</div>
        <ol className="rv-box__list">
          {units.map((u, i) => {
            const a = v[u.id] ?? {};
            const uq = u.qty ?? 1;
            const firstOfBundle = u.bundle && units[i - 1]?.bundle !== u.bundle;
            const state = !ready(u) ? (i === cur ? 'Sprawdzasz' : 'Czeka') : a.missing ? 'Brak w paczce' : kind === 'complaint' || !a.fate ? 'Sprawdzone' : FATE_LABEL[a.fate];
            return (
              <li key={u.id}>
                {firstOfBundle && <span className="rv-box__group">{u.bundle}</span>}
                <button type="button" className="rv-box__row" aria-current={i === cur || undefined} data-indent={!!u.bundle || undefined} onClick={() => setCur(i)}>
                  <Thumb src={u.img} size={36} />
                  <span className="rv-box__text"><b>{u.name}</b><small data-done={ready(u) || undefined}>{state}</small></span>
                  <span className="rv-box__n" data-over={(counts[u.id] ?? uq) > uq || undefined}><b>{ready(u) && !a.missing ? (counts[u.id] ?? uq) : 0}</b>/{uq}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {kind === 'return' && <button type="button" className="rv-box__add">Dodaj produkt spoza zwrotu <NewPin n={1} /></button>}
        <footer className="rv-box__foot">
          {kind !== 'complaint' && <p>Sztuki „na stan” wracają do sprzedaży po zamknięciu paczki.</p>}
          <Button tone="secondary" disabled={checked < units.length} onClick={() => go(kind === 'return' ? 'receive-done' : 'receive-scan')}>Zamknij paczkę</Button>
        </footer>
      </aside>
    </div>
  );
}

function Step({ n, state, title, optional, note, children }: { n: number; state: StepState; title: ReactNode; optional?: boolean; note?: string; children: ReactNode }): ReactElement {
  return (
    <li className="rv-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="rv-step__n" aria-hidden="true">{state === 'done' ? <Tick /> : n}</span>
      <div className="rv-step__body">
        <h3>{title}{optional ? <span className="rv-step__opt">nieobowiązkowe</span> : null}</h3>
        {children}
        {note ? <p className="rv-step__note">{note}</p> : null}
      </div>
    </li>
  );
}

function Tick(): ReactElement {
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function PhotoAdd({ label, disabled }: { label: string; disabled?: boolean }): ReactElement {
  return (
    <button type="button" className="rv-photo-add" disabled={disabled}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h2.5l1.5-2h4l1.5 2H16a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z M10 13.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
      {label}
    </button>
  );
}

/* ---------- all units checked ---------- */
function Done({ go }: { go: Go }): ReactElement {
  return <ParcelSummary s={SUMMARY.main} go={go} closeTo="receive-closed" backTo="receive-item" />;
}
