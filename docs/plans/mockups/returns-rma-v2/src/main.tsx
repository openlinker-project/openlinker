// SCRATCH - untracked. Generic frame of an OpenLinker mockup artifact. Five views, one MockPanel, the real app
// shell around the proposal. Per-mockup content lives in content.tsx; edit this file only to fix the frame.
import './mock-api'; // first: patches fetch before any api client exists
// The mockups are Polish: start the real shell in Polish unless the reader picked a language before.
try { if (!localStorage.getItem('openlinker.locale')) localStorage.setItem('openlinker.locale', 'pl'); } catch { /* storage is optional */ }
import { useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

import '../index.css';
// The app loads this second, in its own main.tsx (phone toolbars scroll sideways there).
import '../styles/bundle-ux.css';
import './mockup.css';
import { loadMessages } from '../shared/i18n/messages';
import { MockPanel, type MpSection } from './mock-panel';
import { BeforeAfter } from './before-after';
import { Providers, RealShell } from './shell';
import * as content from './content';
import { PlanView } from './rma-plan';
import { FinalRunView } from './rma-final';
import { CHANGES, FLOW, MOCKUP, NEW, OPEN, PAIRS, PROPOSAL_PAGE, Proposal, STATES, TODAY, UNCHANGED, WHY, type StateId } from './content';

// Optional second axis: alternative designs of the same change (content.tsx may export VARIANTS). Orthogonal to STATES.
interface VariantOption { value: string; label: string; hint?: string }
const VARIANTS: readonly VariantOption[] = (content as { VARIANTS?: readonly VariantOption[] }).VARIANTS ?? [];

const VIEWS = [
  { id: 'po-co', label: 'Po co to jest' },
  { id: 'dzis', label: 'Dziś' },
  { id: 'po-zmianie', label: 'Po zmianie' },
  { id: 'przed-po', label: 'Przed i po' },
  { id: 'zmiany', label: 'Co się zmienia' },
  { id: 'plan', label: 'Plan wdrożenia' },
  { id: 'testy', label: 'Testy końcowe' },
] as const;
type View = (typeof VIEWS)[number]['id'];
const readView = (): View => { const h = location.hash.slice(1); return (VIEWS.find((v) => v.id === h)?.id ?? 'po-co'); };
const cx = (...c: (string | false | undefined)[]): string => c.filter(Boolean).join(' ');

/* ---------------------------------------------------------------- document views */
function DocHead({ view }: { view: View }): ReactElement {
  return (
    <header className="mk-doc__head">
      <a className="mk-doc__issue" href={MOCKUP.issueUrl} target="_blank" rel="noreferrer">{MOCKUP.issue}</a>
      <h1>{MOCKUP.title}</h1>
      <nav className="mk-tabs" aria-label="Widoki makiety">
        {VIEWS.map((v) => <a key={v.id} href={`#${v.id}`} aria-current={v.id === view ? 'page' : undefined}>{v.label}</a>)}
      </nav>
    </header>
  );
}

function WhyView(): ReactElement {
  return (
    <div className="mk-stack">
      <p className="mk-lead mk-enter">{WHY.problem}</p>
      <p className="mk-muted mk-enter" style={{ ['--i' as string]: 1 }}>{WHY.who}</p>
      <section className="mk-card mk-enter" style={{ ['--i' as string]: 2 }}>
        <span className="mk-eyebrow">{WHY.example.label}</span>
        <p className="mk-example">{WHY.example.text}</p>
        <ol className="mk-steps">
          {WHY.scenario.map((s, i) => <li key={i} className={cx(s.bad && 'is-bad')}><span className="mk-steps__n">{i + 1}</span>{s.text}</li>)}
        </ol>
      </section>
      <section className="mk-card mk-card--quiet mk-enter" style={{ ['--i' as string]: 3 }}>
        <span className="mk-eyebrow">Po zmianie</span>
        <p className="mk-example">{WHY.outcome}</p>
        <a className="mk-link" href="#po-zmianie">Zobacz propozycję</a>
      </section>
      {/* Optional WHY.decision: the one question the reviewer must answer, so it is not buried in "Co się zmienia". */}
      {'decision' in WHY && WHY.decision ? (
        <section className="mk-card mk-card--decision mk-enter" style={{ ['--i' as string]: 4 }}>
          <span className="mk-eyebrow">Do decyzji</span>
          <p className="mk-example">{String(WHY.decision)}</p>
        </section>
      ) : null}
    </div>
  );
}

function TodayView(): ReactElement {
  return (
    <div className="mk-stack">
      {TODAY.map((s, i) => (
        <figure key={s.src} className="mk-shot mk-enter" style={{ ['--i' as string]: i }}>
          <figcaption><strong>{s.title}</strong><span>{s.caption}</span></figcaption>
          <img src={s.src} alt={s.title} loading="lazy" />
        </figure>
      ))}
    </div>
  );
}

function PairsView(): ReactElement {
  const [cur, setCur] = useState(PAIRS[0]?.id);
  const pair = PAIRS.find((p) => p.id === cur) ?? PAIRS[0];
  return (
    <div className="mk-stack">
      {PAIRS.length > 1 && (
        <div className="mk-seg" role="tablist" aria-label="Ekran">
          {PAIRS.map((p) => <button key={p.id} type="button" role="tab" aria-selected={p.id === pair.id} onClick={() => setCur(p.id)}>{p.title}</button>)}
        </div>
      )}
      {pair && <div key={pair.id} className="mk-enter"><BeforeAfter pair={pair} /></div>}
    </div>
  );
}

function ChangesView(): ReactElement {
  return (
    <div className="mk-stack">
      <section className="mk-card mk-enter mk-flow" aria-labelledby="mk-flow-t">
        <h2 id="mk-flow-t">{FLOW.title}</h2>
        <p className="mk-muted">{FLOW.sub}</p>
        <a className="mk-flow__start" href={`?state=${FLOW.start.state}#po-zmianie`}>{FLOW.start.label}</a>
        <div className="mk-flow__branches">
          {FLOW.branches.map((b) => (
            <div key={b.label} className="mk-flow__branch">
              <span className="mk-flow__pick">{b.label}</span>
              <ol>
                {b.steps.map((st) => <li key={st.label}>{st.state ? <a href={`?state=${st.state}#po-zmianie`}>{st.label}</a> : <span>{st.label}</span>}</li>)}
              </ol>
            </div>
          ))}
        </div>
      </section>
      <section className="mk-card mk-enter">
        <div className="mk-diff" role="table" aria-label="Co się zmienia">
          <div className="mk-diff__row mk-diff__row--head" role="row"><span role="columnheader">Gdzie</span><span role="columnheader">Dziś</span><span role="columnheader">Po zmianie</span></div>
          {CHANGES.map((c) => <div key={c.area} className="mk-diff__row" role="row"><strong role="cell">{c.area}</strong><span role="cell" className="mk-muted">{c.before}</span><span role="cell">{c.after}</span></div>)}
        </div>
      </section>
      <section className="mk-card mk-enter" aria-labelledby="mk-new-t">
        <h2 id="mk-new-t" className="mk-new-h">Nowe w OpenLinkerze</h2>
        <p className="mk-muted mk-new-sub">Tego OL dziś nie umie (sprawdzone w kodzie 21.12). Numery to pinezki na ekranach.</p>
        <div className="mk-diff" role="table" aria-label="Nowe w OpenLinkerze">
          <div className="mk-diff__row mk-diff__row--head mk-new-row" role="row"><span role="columnheader">Nr</span><span role="columnheader">W makiecie</span><span role="columnheader">OL dziś</span></div>
          {NEW.map((x) => <div key={x.n} className="mk-diff__row mk-new-row" role="row"><span role="cell"><span className="mk-new-num">{x.n}</span></span><strong role="cell">{x.what}</strong><span role="cell" className="mk-muted">{x.today}</span></div>)}
        </div>
      </section>
      {UNCHANGED.length > 0 && (
        <section className="mk-card mk-card--quiet mk-enter" style={{ ['--i' as string]: 1 }}>
          <span className="mk-eyebrow">Bez zmian</span>
          <ul className="mk-list">{UNCHANGED.map((u) => <li key={u}>{u}</li>)}</ul>
        </section>
      )}
      {OPEN.length > 0 && (
        <section className="mk-card mk-card--quiet mk-enter" style={{ ['--i' as string]: 2 }}>
          <span className="mk-eyebrow">Do decyzji</span>
          <ul className="mk-list">{OPEN.map((u) => <li key={u}>{u}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- app */
interface Sim { state: StateId; variant: string; theme: 'light' | 'dark'; phone: boolean; marks: boolean }
const DEF: Sim = { state: STATES[0].value, variant: VARIANTS[0]?.value ?? '', theme: 'light', phone: false, marks: true };
// ?state=<id>&theme=dark&phone=1 pre-selects the panel, so scripts/shots.mjs can capture any state as a real screenshot.
const q = new URLSearchParams(location.search);
// ?panel=0 starts with the MockPanel collapsed, so a screenshot shows the page and not the panel.
if (q.get('panel') === '0') { try { localStorage.setItem(`mp:${MOCKUP.id}:open`, 'false'); } catch { /* storage is optional */ } }
const START: Sim = {
  state: (STATES.find((o) => o.value === q.get('state'))?.value ?? DEF.state) as StateId,
  variant: VARIANTS.find((o) => o.value === q.get('variant'))?.value ?? DEF.variant,
  theme: q.get('theme') === 'dark' ? 'dark' : 'light',
  phone: q.get('phone') === '1',
  marks: q.get('marks') !== '0',
};
// ?chrome=0 drops the MockPanel entirely, so a pixel comparison with the real app sees only the page.
const CHROME = q.get('chrome') !== '0';

function App(): ReactElement {
  const [view, setView] = useState<View>(readView);
  const [s, setS] = useState<Sim>(START);
  const set = (p: Partial<Sim>): void => setS((x) => ({ ...x, ...p }));

  useEffect(() => {
    const f = (): void => { setView(readView()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  // The app's ThemeProvider owns data-theme; the panel just writes the same storage key and attribute.
  useEffect(() => {
    try { localStorage.setItem('openlinker.theme', s.theme); } catch { /* storage is optional */ }
    document.documentElement.dataset.theme = s.theme;
  }, [s.theme]);
  // ?marks=0 or the panel hides change pins (.mk-pin), outlines (.mk-mark) and struck-out removals (.mk-gone).
  useEffect(() => { document.documentElement.dataset.marks = s.marks ? 'on' : 'off'; }, [s.marks]);

  const sections: MpSection[] = [
    { id: 'mock', title: 'Makieta', defaultOpen: true, controls: [
      { id: 'theme', type: 'choice', label: 'Motyw', value: s.theme, defaultValue: 'light', onChange: (v) => set({ theme: v as Sim['theme'] }), options: [{ value: 'light', label: 'Jasny' }, { value: 'dark', label: 'Ciemny' }] },
      { id: 'device', type: 'choice', label: 'Urządzenie', value: s.phone ? 'phone' : 'auto', defaultValue: 'auto', onChange: (v) => set({ phone: v === 'phone' }), options: [{ value: 'auto', label: 'Ten ekran' }, { value: 'phone', label: 'Telefon' }] },
      { id: 'marks', type: 'choice', label: 'Oznaczenia zmian', value: s.marks ? 'on' : 'off', defaultValue: 'on', onChange: (v) => set({ marks: v === 'on' }), options: [{ value: 'on', label: 'Pokaż' }, { value: 'off', label: 'Ukryj' }] },
    ] },
    { id: 'variant', title: 'Wariant układu', hidden: view !== 'po-zmianie' || VARIANTS.length === 0, defaultOpen: true, onReset: () => set({ variant: DEF.variant }), controls: [
      { id: 'va', type: 'choice', as: 'chips', label: 'Który projekt', value: s.variant, defaultValue: DEF.variant, onChange: (v) => set({ variant: v }), options: VARIANTS.map((o) => ({ ...o })) },
    ] },
    { id: 'state', title: 'Stan ekranu', hidden: view !== 'po-zmianie', defaultOpen: true, onReset: () => set({ state: DEF.state }), controls: [
      { id: 'st', type: 'choice', as: 'chips', label: 'Co widzi operator', value: s.state, defaultValue: DEF.state, onChange: (v) => set({ state: v as StateId }), options: STATES.map((o) => ({ ...o })) },
    ] },
  ];

  const doc = view !== 'po-zmianie';
  // PROPOSAL_PAGE may depend on the state, so one mockup can span several screens (catalog, settings...).
  const page = typeof PROPOSAL_PAGE === 'function' ? PROPOSAL_PAGE(s.state, s.variant) : PROPOSAL_PAGE;
  return (
    <div className={cx('mk-root', s.phone && 'mk-root--phone')} data-mk-state={doc ? undefined : s.state}>
      <div className="mk-device">
        {doc ? (
          <Providers>
            <main className="mk-doc">
              <DocHead view={view} />
              <div key={view} className="mk-view">
                {view === 'po-co' && <WhyView />}
                {view === 'dzis' && <TodayView />}
                {view === 'przed-po' && <PairsView />}
                {view === 'zmiany' && <ChangesView />}
                {view === 'plan' && <PlanView />}
                {view === 'testy' && <FinalRunView />}
              </div>
            </main>
          </Providers>
        ) : (
          <RealShell path={page.path} crumb={page.crumb} pages={page.pages}>
            <div key={`${s.state}:${s.variant}`} className="mk-view"><Proposal state={s.state} variant={s.variant} go={(st) => set({ state: st })} /></div>
          </RealShell>
        )}
      </div>
      {CHROME && <MockPanel
        id={MOCKUP.id} title={MOCKUP.title} subtitle={`Makieta do ${MOCKUP.issue}`}
        links={VIEWS.map((v) => ({ href: `#${v.id}`, label: v.label }))}
        sections={sections}
        summary={[VIEWS.find((v) => v.id === view)?.label ?? '', view === 'po-zmianie' ? VARIANTS.find((o) => o.value === s.variant)?.label ?? '' : '', view === 'po-zmianie' ? STATES.find((o) => o.value === s.state)?.label ?? '' : ''].filter(Boolean)}
        footer={<>Klawisz <kbd>\</kbd> zwija panel.</>}
      />}
    </div>
  );
}

// Load the Polish copy before the first render: without it a feature namespace (e.g. orders) can stay English.
void loadMessages('pl').catch(() => undefined).finally(() => {
  createRoot(document.getElementById('root') as HTMLElement).render(<App />);
});
