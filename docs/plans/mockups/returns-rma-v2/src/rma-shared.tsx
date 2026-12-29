// SCRATCH - untracked. Small pieces every RMA screen shares.
import type { ReactElement, ReactNode } from 'react';

import type { StateId } from './content';
import { NEW, type NewN } from './rma-new';

/** Pin for a mockup element OpenLinker cannot do today. Hidden with „Oznaczenia zmian: Ukryj”. */
export function NewPin({ n }: { n: NewN }): ReactElement {
  const it = NEW.find((x) => x.n === n)!;
  return <span className="mk-pin mk-pin--inline mk-pin--new" tabIndex={0} data-tip={`Nowe w OL: ${it.what}. Dziś: ${it.today}`} aria-label={`Nowa funkcja ${n}: ${it.what}`}>{n}</span>;
}

export type Go = (s: StateId) => void;

export function PageHead({ title, sub, back, actions }: { title: ReactNode; sub?: ReactNode; back?: { label: string; onClick: () => void }; actions?: ReactNode }): ReactElement {
  return (
    <header className="rv-head">
      <div className="rv-head__text">
        {back ? <button type="button" className="rv-back" onClick={back.onClick}>{back.label}</button> : null}
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {actions ? <div className="rv-head__actions">{actions}</div> : null}
    </header>
  );
}

export function Thumb({ src, size = 40 }: { src?: string; size?: number }): ReactElement {
  return src
    ? <img className="rv-thumb" src={src} alt="" width={size} height={size} style={{ width: size, height: size }} />
    : <span className="rv-thumb rv-thumb--empty" style={{ width: size, height: size }} aria-hidden="true" />;
}

/** A choice set drawn as quiet tiles. Radio semantics, so arrows and Space work like a native group. */
export function Choice<T extends string>({ name, label, options, value, onChange, cols = 2, hideLegend, disabled }: {
  name: string; label: string; options: readonly { value: T; label: string; hint?: string }[];
  value: T | null; onChange: (v: T) => void; cols?: 1 | 2; hideLegend?: boolean; disabled?: boolean;
}): ReactElement {
  return (
    <fieldset className="rv-choice" data-cols={cols} disabled={disabled}>
      <legend className={hideLegend ? 'sr-only' : undefined}>{label}</legend>
      <div className="rv-choice__grid">
        {options.map((o) => (
          <label key={o.value} className="rv-opt" data-on={value === o.value || undefined}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="rv-opt__label">{o.label}</span>
            {o.hint ? <span className="rv-opt__hint">{o.hint}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** An answered question folded to one line, so the screen only ever asks one thing. */
export function Answer({ label, value, onChange }: { label: string; value: string; onChange: () => void }): ReactElement {
  return (
    <div className="rv-answer">
      <span className="rv-answer__label">{label}</span>
      <span className="rv-answer__value">{value}</span>
      <button type="button" className="rv-link" onClick={onChange}>Zmień</button>
    </div>
  );
}

export function Steps({ items }: { items: { label: string; meta: string; state: 'done' | 'now' | 'next' }[] }): ReactElement {
  return (
    <>
    <ol className="rv-steps" aria-label="Przebieg">
      {items.map((s) => (
        <li key={s.label} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined}>
          <span className="rv-steps__mark" aria-hidden="true" />
          <b>{s.label}</b>
          <small>{s.meta}</small>
        </li>
      ))}
    </ol>
    {/* The older panels (money, custody, correction, history) open from here, as in the app. */}
    <button type="button" className="rv-link rv-link--quiet">Szczegóły i historia</button>
    </>
  );
}

export function Photos({ items }: { items: { src: string; alt: string }[] }): ReactElement {
  return (
    <ul className="rv-photos">
      {items.map((p) => <li key={p.src}><img src={p.src} alt={p.alt} /></li>)}
    </ul>
  );
}
