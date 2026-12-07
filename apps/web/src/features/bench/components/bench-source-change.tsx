/**
 * Bench Source Change (#3961, mockup `source-quantity-change.html` - bench)
 *
 * The bench's one hard signal while a box holds more units than the order now
 * asks for: how many to take out, of which item, and from which shelf. It
 * replaces the generic "On hold" alert for that case, because "put the tote
 * back" is the wrong instruction when one unit simply has to come out first.
 *
 * One card per line to take out; in practice there is almost always one.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import type { BenchParcelLine, BenchParcelSourceChange } from '../api/bench-parcel.types';
import { useMessages, usePlural } from '../../../shared/i18n';
import { BenchPhoto } from './bench-photo';

export interface BenchSourceChangeProps {
  readonly sourceChange: BenchParcelSourceChange;
  readonly lines: readonly BenchParcelLine[];
  /**
   * "Done, I took it out" for one line. Absent hides the button (a session that
   * may not write at the bench reads the card but cannot confirm it).
   */
  readonly onTakenOut?: (workLineId: string) => void;
  /** A confirmation is in flight; the button is disabled so it is not sent twice. */
  readonly pending?: boolean;
}

export function BenchSourceChange({
  sourceChange,
  lines,
  onTakenOut,
  pending = false,
}: BenchSourceChangeProps): ReactElement | null {
  const copy = useMessages('bench').sourceChange;
  const plural = usePlural();
  const entries = sourceChange.takeOut
    .map((entry) => ({ entry, line: lines.find((candidate) => candidate.workLineId === entry.workLineId) }))
    .filter(({ entry }) => entry.units > 0);
  if (entries.length === 0) return null;

  return (
    <>
      {entries.map(({ entry, line }) => {
        const name = line?.name ?? copy.unnamedItem;
        return (
          <section
            key={entry.workLineId}
            className="bench-stage bench-block bench-block--take"
            role="alertdialog"
            aria-labelledby={`bench-take-${entry.workLineId}`}
            data-testid="bench-source-change"
          >
            <p className="bench-eyebrow">{copy.eyebrow}</p>
            <div className="bench-now">
              <span className="bench-take">
                <BenchPhoto imageUrl={line?.imageUrl ?? null} name={name} size={200} />
                <span className="bench-take__minus">{`\u2212${String(entry.units)}`}</span>
              </span>
              <div className="bench-now__info">
                <h2 id={`bench-take-${entry.workLineId}`} className="bench-now__name">
                  {copy.takeOutHeading}
                  {name}
                </h2>
                <p className="bench-now__lead">
                  {line?.binCode
                    ? plural(entry.units, copy.takeOutBin, { bin: line.binCode })
                    : plural(entry.units, copy.takeOutShelf)}
                </p>
                {onTakenOut === undefined ? null : (
                  <button
                    type="button"
                    className="bench-btn bench-btn--primary bench-btn--lg"
                    disabled={pending}
                    onClick={() => {
                      onTakenOut(entry.workLineId);
                    }}
                  >
                    {copy.takenOutAction}
                  </button>
                )}
                <p className="bench-fine">{copy.takeOutNote}</p>
              </div>
            </div>
          </section>
        );
      })}
    </>
  );
}
