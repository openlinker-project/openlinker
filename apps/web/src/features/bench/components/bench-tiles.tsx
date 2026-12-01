/**
 * Units of the current line: tiles up to 8, a count bar above (#4348)
 *
 * Each tile explains itself in the app's shared hover card (`PopoverOnHover`
 * with a `PopoverCard`, the same family as the warning and info marks
 * elsewhere): what the unit is ("Unit 1 of 2: scanned") and what, if
 * anything, the packer does about it. An empty box on its own does not say
 * whether it is the next one or one further along.
 *
 * A tile is a button so the card opens on keyboard focus and on a tap, not
 * only on hover, exactly as the other marks do. Tabbing onto it is safe at a
 * scanner-driven station: the scanner listens on `document` and needs no
 * focused field (see `useScannerInput`), and Enter on a tile only toggles its card.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { PopoverCard } from '../../../shared/ui/popover-card';
import { PopoverOnHover } from '../../../shared/ui/popover-on-hover';
import { BenchIcon } from './bench-icons';

export interface BenchTilesProps {
  readonly verified: number;
  readonly required: number;
  /** Gestures out and unanswered for this line. */
  readonly pending: number;
}

const MAX_TILES = 8;
const CARD_WIDTH = 300;

type TileState = 'on' | 'wait' | 'next' | 'todo';

const ICONS: Record<TileState, ReactElement> = {
  on: <BenchIcon.Check />,
  wait: <BenchIcon.Clock />,
  next: <BenchIcon.Scan />,
  todo: <BenchIcon.Box />,
};

export function BenchTiles({ verified, required, pending }: BenchTilesProps): ReactElement {
  const copy = useMessages('bench').stage;
  const aria = interpolate(copy.unitsAria, { v: verified, q: required });
  if (required > MAX_TILES) {
    const percent = Math.round((verified / required) * 100);
    return (
      <div className="bench-tiles bench-count" aria-label={aria} data-testid="bench-count">
        <span className="bench-tiles__n">
          <b>{verified}</b> {copy.of} {required}
          {pending > 0 ? <small> · {interpolate(copy.inFlight, { n: pending })}</small> : null}
        </span>
        <span className="bench-count__bar">
          <i style={{ width: `${String(percent)}%` }} />
        </span>
        <small className="bench-count__left">
          {interpolate(copy.countLeft, { n: required - verified })}
        </small>
      </div>
    );
  }
  const text: Record<TileState, { title: string; hint: string }> = {
    on: { title: copy.tileDone, hint: copy.tileDoneHint },
    wait: { title: copy.tileSent, hint: copy.tileSentHint },
    next: { title: copy.tileNext, hint: copy.tileNextHint },
    todo: { title: copy.tileTodo, hint: copy.tileTodoHint },
  };
  return (
    <div className="bench-tiles" aria-label={aria} data-testid="bench-tiles">
      <span className="bench-tiles__row">
        {Array.from({ length: required }, (_, index) => {
          const counted = index < verified;
          const waiting = !counted && index < verified + pending;
          // The first tile with nothing said about it yet is the one a scan will count.
          const next = !counted && !waiting && index === verified + pending;
          const state: TileState = counted ? 'on' : waiting ? 'wait' : next ? 'next' : 'todo';
          const label = interpolate(text[state].title, { n: index + 1, q: required });
          return (
            <PopoverOnHover
              key={index}
              ariaLabel={label}
              width={CARD_WIDTH}
              trigger={(triggerProps) => (
                <button
                  type="button"
                  className={`bench-tile ${state}`}
                  aria-label={label}
                  {...triggerProps}
                >
                  {counted ? (
                    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.6l4.2 4.2L19 7.2" />
                    </svg>
                  ) : null}
                </button>
              )}
            >
              <PopoverCard
                tone={state === 'next' ? 'info' : 'neutral'}
                icon={ICONS[state]}
                title={label}
                summary={text[state].hint}
              />
            </PopoverOnHover>
          );
        })}
      </span>
      <span className="bench-tiles__n">
        <b>{verified}</b> {copy.of} {required}
      </span>
    </div>
  );
}
