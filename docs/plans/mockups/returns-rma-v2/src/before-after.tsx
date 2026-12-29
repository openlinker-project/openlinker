// SCRATCH - untracked. Before/after slider over two REAL screenshots of the same screen and viewport.
// Drag the handle, click anywhere, or use the arrow keys (Home/End jump). The two images must have the same
// size; when they don't, the "after" one is letterboxed, which the check script reports.
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';

export interface BeforeAfterPair {
  id: string;
  /** What screen and which state, in plain words: "Zamówienie #1042, paczka wysłana". */
  title: string;
  before: string;
  after: string;
  /** One short line under the slider: what to look at. */
  note?: string;
}

const clamp = (n: number): number => Math.min(100, Math.max(0, n));

export function BeforeAfter({ pair, beforeLabel = 'Dziś', afterLabel = 'Po zmianie' }: { pair: BeforeAfterPair; beforeLabel?: string; afterLabel?: string }): ReactElement {
  const [pos, setPos] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef(false);

  const fromX = useCallback((x: number): void => {
    const r = box.current?.getBoundingClientRect();
    if (r) setPos(clamp(((x - r.left) / r.width) * 100));
  }, []);
  const down = (e: PointerEvent): void => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); fromX(e.clientX); };
  const move = (e: PointerEvent): void => { if (drag.current) fromX(e.clientX); };
  const up = (): void => { drag.current = false; };
  const key = (e: KeyboardEvent): void => {
    const step = e.shiftKey ? 10 : 2;
    const next = { ArrowLeft: pos - step, ArrowRight: pos + step, Home: 0, End: 100 }[e.key];
    if (next !== undefined) { e.preventDefault(); setPos(clamp(next)); }
  };

  return (
    <figure className="mk-ba">
      <div
        ref={box} className="mk-ba__stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={{ ['--pos' as string]: `${pos}%` }}
      >
        <img className="mk-ba__img" src={pair.before} alt={`${beforeLabel}: ${pair.title}`} draggable={false} />
        <img className="mk-ba__img mk-ba__img--after" src={pair.after} alt={`${afterLabel}: ${pair.title}`} draggable={false} />
        <span className="mk-ba__tag mk-ba__tag--l" aria-hidden="true">{beforeLabel}</span>
        <span className="mk-ba__tag mk-ba__tag--r" aria-hidden="true">{afterLabel}</span>
        <div
          className="mk-ba__handle" role="slider" tabIndex={0} aria-label="Przesuń, aby porównać"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos)} aria-valuetext={`${Math.round(pos)}% ${afterLabel}`}
          onKeyDown={key}
        ><span /></div>
      </div>
      {pair.note && <figcaption className="mk-ba__note">{pair.note}</figcaption>}
    </figure>
  );
}
