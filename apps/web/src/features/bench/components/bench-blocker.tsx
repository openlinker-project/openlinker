/**
 * A stop that says what happened and the one thing to do now (#4354)
 *
 * Held ("this parcel was just held" with the reason), cancelled, or a refusal this
 * build does not know. The rest of the station dims behind it (the parent adds
 * `is-blocked`). Units already packed stay in the history; "Details" shows them.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { BenchIcon } from './bench-icons';

export type BenchBlockerKind = 'held' | 'cancelled' | 'unknown';

export interface BenchBlockerProps {
  readonly kind: BenchBlockerKind;
  /** A `HoldReason` code for `held`; any value not in the copy reads as the generic reason. */
  readonly reason: string | null;
  /** Units already packed, for the "stay in the history" line. */
  readonly done?: number;
  readonly total?: number;
  readonly onBack: () => void;
}

export function BenchBlocker({
  kind,
  reason,
  done = 0,
  total = 0,
  onBack,
}: BenchBlockerProps): ReactElement {
  const copy = useMessages('bench').stage.blocker;
  const hold = useMessages('bench').queue.hold;
  const reasons = hold.reasons as Readonly<Record<string, string>>;
  const details = hold.reasonDetails as Readonly<Record<string, string>>;
  const reasonText = reason === null ? hold.generic : (reasons[reason] ?? hold.generic);
  const reasonDetail = reason === null ? undefined : details[reason];
  const held = kind === 'held';
  const unknown = kind === 'unknown';
  return (
    <section
      className="bench-stage bench-block"
      role="alertdialog"
      aria-labelledby="bench-blocker-title"
      aria-describedby="bench-blocker-desc"
      data-testid="bench-blocker"
    >
      <span className="bench-block__ic">
        {held ? <BenchIcon.Pause size={26} /> : unknown ? <BenchIcon.Alert size={26} /> : <BenchIcon.Cancel size={26} />}
      </span>
      {unknown ? null : (
        <p className="bench-eyebrow">
          {held ? interpolate(copy.heldEyebrow, { reason: reasonText }) : copy.cancelledEyebrow}
        </p>
      )}
      <h2 id="bench-blocker-title">
        {held ? copy.heldHeading : unknown ? copy.unknownTitle : copy.cancelledHeading}
      </h2>
      <p id="bench-blocker-desc">
        {held ? (
          <>
            {copy.givenReason}
            <b>{reasonText}</b>
            {'. '}
            {reasonDetail === undefined ? null : `${reasonDetail} `}
            {copy.heldTail}
          </>
        ) : unknown ? (
          copy.unknownInstruction
        ) : (
          copy.cancelledBody
        )}
      </p>
      <button type="button" className="bench-btn bench-btn--primary bench-btn--lg" onClick={onBack}>
        {held ? copy.setAside : copy.back}
      </button>
      <details className="bench-more">
        <summary>{copy.details}</summary>
        <p>{interpolate(copy.detailsBody, { done, total })}</p>
      </details>
    </section>
  );
}
