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

import { useMessages } from '../../../shared/i18n';
import { BenchIcon } from './bench-icons';

export type BenchBlockerKind = 'held' | 'cancelled' | 'unknown';

export interface BenchBlockerProps {
  readonly kind: BenchBlockerKind;
  /** A `HoldReason` code for `held`; any value not in the copy reads as the generic reason. */
  readonly reason: string | null;
  readonly onBack: () => void;
}

export function BenchBlocker({ kind, reason, onBack }: BenchBlockerProps): ReactElement {
  const copy = useMessages('bench').stage.blocker;
  const reasons = useMessages('bench').queue.hold.reasons as Readonly<Record<string, string>>;
  const generic = useMessages('bench').queue.hold.generic;
  const reasonText = reason === null ? generic : (reasons[reason] ?? generic);
  const title =
    kind === 'held' ? copy.heldTitle : kind === 'cancelled' ? copy.cancelledTitle : copy.unknownTitle;
  const instruction =
    kind === 'held' ? copy.heldInstruction : kind === 'cancelled' ? copy.cancelledInstruction : copy.unknownInstruction;
  return (
    <section className="bench-blocker" role="alert" data-testid="bench-blocker">
      <BenchIcon.Alert size={22} />
      <div>
        <h2>{kind === 'held' ? `${title} · ${reasonText}` : title}</h2>
        <p>{instruction}</p>
        <p className="bench-fine">{copy.body}</p>
      </div>
      <button type="button" className="bench-btn bench-btn--primary bench-btn--lg" onClick={onBack}>
        {kind === 'held' ? copy.setAside : copy.back}
      </button>
    </section>
  );
}
