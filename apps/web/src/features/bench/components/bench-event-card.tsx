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
  const title =
    kind === 'reassigned' ? copy.reassigned : kind === 'done-elsewhere' ? copy.doneElsewhere : copy.gone;
  return (
    <section className="bench-blocker bench-blocker--event" role="status" data-testid="bench-event-card">
      <BenchIcon.Info size={22} />
      <div>
        <h2>{title}</h2>
      </div>
      <button type="button" className="bench-btn bench-btn--primary bench-btn--lg" onClick={onBack}>
        {copy.back}
      </button>
    </section>
  );
}
