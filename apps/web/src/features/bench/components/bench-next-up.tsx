/**
 * The next-up strip for a parcel with more than eight lines (#4348)
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import type { BenchParcelLine } from '../api/bench-parcel.types';
import { BenchPhoto } from './bench-photo';

export interface BenchNextUpProps {
  readonly lines: readonly BenchParcelLine[];
  readonly currentId: string;
}

export function BenchNextUp({ lines, currentId }: BenchNextUpProps): ReactElement {
  const copy = useMessages('bench').stage;
  const open = lines.filter((line) => line.verifiedQuantity < line.requiredQuantity);
  const index = lines.findIndex((line) => line.workLineId === currentId);
  const next = open.filter((line) => line.workLineId !== currentId).slice(0, 4);
  return (
    <div className="bench-next" data-testid="bench-next-up">
      <span className="bench-next__pos">
        {interpolate(copy.nextPos, { i: index + 1, n: lines.length })} ·{' '}
        {interpolate(copy.nextLeft, { n: open.length })}
      </span>
      <span className="bench-next__list">
        {copy.next}
        {next.map((line) => (
          <span key={line.workLineId} className="bench-next__it" title={line.name ?? undefined}>
            <BenchPhoto imageUrl={line.imageUrl} name={line.name} size={28} />
            {line.requiredQuantity > 1 ? <b>×{line.requiredQuantity}</b> : null}
          </span>
        ))}
        {open.length > 5 ? <small>+{open.length - 5}</small> : null}
      </span>
    </div>
  );
}
