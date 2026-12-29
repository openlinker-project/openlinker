/**
 * An event from outside that ends this parcel at this bench (#4354)
 *
 * Reassigned to another packer, marked done on another station, or no longer here.
 * Each says what happened and offers the one way out: back to the list.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { BenchIcon } from './bench-icons';

export type BenchEventKind = 'reassigned' | 'done-elsewhere' | 'gone';

export interface BenchEventCardProps {
  readonly kind: BenchEventKind;
  readonly onBack: () => void;
}

export function BenchEventCard({ kind, onBack }: BenchEventCardProps): ReactElement {
  const copy = useMessages('bench').stage.event;
  const [title, body] =
    kind === 'reassigned'
      ? [copy.reassigned, copy.reassignedBody]
      : kind === 'done-elsewhere'
        ? [copy.doneElsewhere, copy.doneElsewhereBody]
        : [copy.gone, copy.goneBody];
  return (
    <section
      className="bench-stage bench-block"
      role="alertdialog"
      aria-labelledby="bench-event-title"
      data-testid="bench-event-card"
    >
      <span className="bench-block__ic">
        <BenchIcon.Lock size={26} />
      </span>
      <h2 id="bench-event-title">{title}</h2>
      <p>{body}</p>
      <button type="button" className="bench-btn bench-btn--primary bench-btn--lg" onClick={onBack}>
        {copy.back}
      </button>
    </section>
  );
}
