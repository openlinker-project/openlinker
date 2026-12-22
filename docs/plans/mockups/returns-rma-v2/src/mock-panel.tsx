// SCRATCH - untracked. MockPanel: one reusable control panel for clickable mockups / artifacts.
// Data-driven: a page describes WHAT can be switched (sections of controls); the panel owns how it looks,
// remembers its state, filters by search, and marks values changed from their default.
// Copy mock-panel.tsx + mock-panel.css into any React artifact; the only dependency is React.
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';

import './mock-panel.css';

export interface MpOption { value: string; label: string; hint?: string; tag?: string; icon?: ReactNode }
interface MpBase { id: string; label?: string; hint?: string; hidden?: boolean }
export type MpControl =
  | (MpBase & { type: 'choice'; value: string; options: MpOption[]; onChange: (v: string) => void; defaultValue?: string; as?: 'auto' | 'segment' | 'chips' | 'select' })
  | (MpBase & { type: 'toggle'; value: boolean; onChange: (v: boolean) => void; defaultValue?: boolean })
  | (MpBase & { type: 'actions'; actions: { label: string; onClick: () => void; tone?: 'default' | 'primary' | 'danger'; icon?: ReactNode; hidden?: boolean }[] })
  | (MpBase & { type: 'note'; text: ReactNode })
  | (MpBase & { type: 'custom'; render: () => ReactNode; keywords?: string });
export interface MpSection { id: string; title: string; icon?: ReactNode; hint?: ReactNode; defaultOpen?: boolean; controls: MpControl[]; onReset?: () => void; hidden?: boolean }
export interface MpLink { href: string; label: string }
export interface MockPanelProps {
  id: string; title: string; subtitle?: string; links?: MpLink[]; sections: MpSection[]; footer?: ReactNode;
  summary?: string[]; lang?: 'pl' | 'en'; shortcut?: string;
}

const T = {
  pl: { search: 'Szukaj ustawienia', nothing: 'Nic nie pasuje.', reset: 'Przywróć', close: 'Zwiń panel', open: 'Otwórz panel makiety', move: 'Przenieś na drugą stronę', changed: 'zmienione', panel: 'Panel makiety', views: 'Widoki' },
  en: { search: 'Search settings', nothing: 'Nothing matches.', reset: 'Reset', close: 'Collapse the panel', open: 'Open the mockup panel', move: 'Move to the other side', changed: 'changed', panel: 'Mockup panel', views: 'Views' },
};
const store = {
  get<V>(k: string, d: V): V { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as V) : d; } catch { return d; } },
  set(k: string, v: unknown): void { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage is optional */ } },
};
const Ico = {
  sliders: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>,
  chev: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>,
  x: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>,
  search: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m20 20-4.2-4.2" /></svg>,
  swap: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h12l-3-3M17 17H5l3 3" /></svg>,
  reset: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" /></svg>,
};

const isChanged = (c: MpControl): boolean => (c.type === 'choice' || c.type === 'toggle') && c.defaultValue !== undefined && c.value !== c.defaultValue;
const textOf = (c: MpControl): string => [c.label, c.hint, c.type === 'choice' ? c.options.map((o) => o.label).join(' ') : '', c.type === 'actions' ? c.actions.map((a) => a.label).join(' ') : '', c.type === 'custom' ? c.keywords ?? '' : ''].join(' ').toLowerCase();

function Choice({ c }: { c: Extract<MpControl, { type: 'choice' }> }): ReactElement {
  const len = c.options.reduce((a, o) => a + o.label.length, 0);
  const as = c.as && c.as !== 'auto' ? c.as : c.options.length > 9 ? 'select' : c.options.length <= 4 && len <= 30 ? 'segment' : 'chips';
  if (as === 'select') {
    return (
      <span className="mp-select"><select value={c.value} onChange={(e) => c.onChange(e.target.value)} aria-label={c.label}>{c.options.map((o) => <option key={o.value} value={o.value}>{o.label}{o.tag ? ` (${o.tag})` : ''}</option>)}</select>{Ico.chev}</span>
    );
  }
  return (
    <span className={as === 'segment' ? 'mp-seg' : 'mp-chips'} role="radiogroup" aria-label={c.label} style={as === 'segment' ? { gridTemplateColumns: `repeat(${c.options.length}, minmax(0, 1fr))` } : undefined}>
      {c.options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={c.value === o.value} title={o.hint} onClick={() => c.onChange(o.value)}>
          {o.icon}{o.label}{o.tag && <em>{o.tag}</em>}{c.defaultValue === o.value && c.value !== o.value && <i className="mp-def" aria-hidden="true" />}
        </button>
      ))}
    </span>
  );
}

function Control({ c }: { c: MpControl }): ReactElement {
  const body = c.type === 'choice' ? <Choice c={c} />
    : c.type === 'toggle' ? <button type="button" role="switch" aria-checked={c.value} className="mp-toggle" onClick={() => c.onChange(!c.value)}><span /></button>
    : c.type === 'actions' ? <span className="mp-acts">{c.actions.filter((a) => !a.hidden).map((a) => <button key={a.label} type="button" className={'mp-act mp-act--' + (a.tone ?? 'default')} onClick={a.onClick}>{a.icon}{a.label}</button>)}</span>
    : c.type === 'note' ? <p className="mp-note">{c.text}</p>
    : <>{c.render()}</>;
  return (
    <div className={'mp-ctl mp-ctl--' + c.type}>
      {c.label && <span className="mp-ctl__lab">{c.label}{isChanged(c) && <i className="mp-dot" title="changed" />}</span>}
      {c.type === 'toggle' ? <span className="mp-ctl__row">{c.hint && <small>{c.hint}</small>}{body}</span> : body}
      {c.hint && c.type !== 'toggle' && <small className="mp-ctl__hint">{c.hint}</small>}
    </div>
  );
}

export function MockPanel({ id, title, subtitle, links, sections, footer, summary, lang = 'pl', shortcut = '\\' }: MockPanelProps): ReactElement {
  const t = T[lang];
  const key = (k: string): string => `mp:${id}:${k}`;
  // ?panel=0 starts collapsed, so an "after" screenshot shows the screen and not the panel.
  const [open, setOpen] = useState<boolean>(() => (new URLSearchParams(location.search).get('panel') === '0' ? false : store.get(key('open'), true)));
  const [side, setSide] = useState<'left' | 'right'>(() => store.get(key('side'), 'left'));
  const [openSecs, setOpenSecs] = useState<Record<string, boolean>>(() => store.get(key('secs'), {}));
  const [q, setQ] = useState('');
  const [hash, setHash] = useState(() => location.hash || (links?.[0]?.href ?? ''));
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => store.set(key('open'), open), [open]);
  useEffect(() => store.set(key('side'), side), [side]);
  useEffect(() => store.set(key('secs'), openSecs), [openSecs]);
  useEffect(() => { const f = (): void => setHash(location.hash); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  useEffect(() => {
    const f = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement;
      if (e.key === shortcut && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) { e.preventDefault(); setOpen((v) => !v); }
      if (e.key === 'Escape' && open && ref.current?.contains(el)) { if (q) setQ(''); else setOpen(false); }
    };
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f);
  }, [open, q, shortcut]);
  const query = q.trim().toLowerCase();
  const visible = useMemo(() => sections.filter((s) => !s.hidden).map((s) => {
    const ctl = s.controls.filter((c) => !c.hidden && (!query || s.title.toLowerCase().includes(query) || textOf(c).includes(query)));
    return { ...s, controls: ctl };
  }).filter((s) => s.controls.length), [sections, query]);
  if (!open) {
    return (
      <button type="button" className={'mp mp--pill mp--' + side} onClick={() => setOpen(true)} aria-label={t.open} title={`${t.open} (${shortcut})`}>
        <span className="mp-ico">{Ico.sliders}</span>
        {(summary ?? [title]).map((x, i) => <span key={i} className={i === 0 ? 'mp-pill__b' : 'mp-pill__s'}>{x}</span>)}
        <kbd>{shortcut}</kbd>
      </button>
    );
  }
  return (
    <aside ref={ref} className={'mp mp--card mp--' + side} aria-label={t.panel}>
      <header className="mp-head">
        <span className="mp-ico mp-ico--brand">{Ico.sliders}</span>
        <span className="mp-head__t"><b>{title}</b>{subtitle && <small>{subtitle}</small>}</span>
        <button type="button" className="mp-iconbtn" onClick={() => setSide(side === 'left' ? 'right' : 'left')} aria-label={t.move} title={t.move}>{Ico.swap}</button>
        <button type="button" className="mp-iconbtn" onClick={() => setOpen(false)} aria-label={t.close} title={`${t.close} (${shortcut})`}>{Ico.x}</button>
      </header>
      {links && links.length > 0 && (
        <nav className="mp-nav" aria-label={t.views}>{links.map((l) => <a key={l.href} href={l.href} aria-current={hash === l.href || (!hash && l === links[0]) ? 'page' : undefined}>{l.label}</a>)}</nav>
      )}
      <label className="mp-search">{Ico.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.search} aria-label={t.search} />{q && <button type="button" onClick={() => setQ('')} aria-label="clear">{Ico.x}</button>}</label>
      <div className="mp-body">
        {visible.map((s) => {
          const isOpen = query ? true : openSecs[s.id] ?? s.defaultOpen ?? false;
          const changed = s.controls.filter(isChanged).length;
          return (
            <section key={s.id} className={'mp-sec' + (isOpen ? ' is-open' : '')}>
              <div className="mp-sec__head">
                <button type="button" className="mp-sec__btn" aria-expanded={isOpen} onClick={() => setOpenSecs((o) => ({ ...o, [s.id]: !isOpen }))}>
                  <span className="mp-sec__chev">{Ico.chev}</span>{s.icon && <span className="mp-sec__ico">{s.icon}</span>}<b>{s.title}</b>
                  {changed > 0 && <em className="mp-sec__badge" title={t.changed}>{changed}</em>}
                </button>
                {s.onReset && changed > 0 && <button type="button" className="mp-reset" onClick={s.onReset} title={t.reset}>{Ico.reset}{t.reset}</button>}
              </div>
              <div className="mp-sec__wrap"><div className="mp-sec__inner">
                {s.hint && <p className="mp-note">{s.hint}</p>}
                {s.controls.map((c) => <Control key={c.id} c={c} />)}
              </div></div>
            </section>
          );
        })}
        {!visible.length && <p className="mp-empty">{t.nothing}</p>}
      </div>
      {footer && <footer className="mp-foot">{footer}</footer>}
    </aside>
  );
}
