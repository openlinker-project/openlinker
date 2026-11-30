/**
 * What the bench draws while a parcel opens (#4361)
 *
 * The facts the queue row already knew (reference, buyer, channel, deadline) render AT ONCE
 * in the order header - chrome that never animates and keeps its size - while the product
 * and the box are shimmering placeholders that reuse the real containers' sizes, so
 * nothing moves when the parcel arrives. The box skeleton carries the row count the queue
 * row knew, so the column does not resize.
 *
 * @module apps/web/src/features/bench/components
 */
import type { CSSProperties, ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { PlatformChip } from '../../../shared/ui';
import type { BenchWork } from '../api/bench-work.types';
import { describeQueueDeadline } from '../lib/bench-queue-deadline';
import { BenchCopyCode } from './bench-copy-code';

export function BenchStageSkeleton({ seed }: { readonly seed?: BenchWork }): ReactElement {
  const stage = useMessages('bench').stage;
  const due = seed === undefined ? null : describeQueueDeadline(seed.dispatchByAt, new Date());
  return (
    <>
      {seed === undefined ? null : (
        <div className="bench-order" data-testid="bench-skeleton-header">
          <BenchCopyCode text={seed.orderReference} />
          {seed.channel == null ? null : (
            <PlatformChip platform={seed.channel.platformType} name={seed.channel.name} />
          )}
          {seed.buyerName === null ? null : <span className="bench-order__buyer">{seed.buyerName}</span>}
          <span className="bench-sp" />
          {due === null || due.time === '' ? null : (
            <span className="bench-order__due">{stage.shipBy.replace('{time}', due.time)}</span>
          )}
        </div>
      )}
      <section className="bench-stage bench-skel" aria-busy="true" aria-label={stage.load.loadingTitle}>
        <div className="bench-now">
          <span className="bench-sk bench-sk--photo" />
          <div className="bench-skel__info">
            <span className="bench-sk bench-sk--chip" />
            <span className="bench-sk bench-sk--h" />
            <span className="bench-sk bench-sk--h2" />
            <span className="bench-sk bench-sk--meta" />
            <div className="bench-skel__tiles">
              <span className="bench-sk bench-sk--tile" />
              <span className="bench-sk bench-sk--tile" />
            </div>
          </div>
        </div>
        <span className="bench-sk bench-sk--line" />
      </section>
    </>
  );
}

export function BenchBoxSkeleton({ rows }: { readonly rows: number }): ReactElement {
  const stage = useMessages('bench').stage;
  return (
    <div className="bench-box bench-skel" aria-busy="true" data-testid="bench-box-skeleton">
      <div className="bench-box__head">
        <p className="bench-label">{stage.box.head}</p>
        <span className="bench-sk bench-sk--cnt" />
      </div>
      <ul>
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="bench-line bench-skel__li" style={{ '--i': index } as CSSProperties}>
            <span className="bench-sk bench-sk--thumb" />
            <span className="bench-line__n">
              <span className="bench-sk bench-sk--l1" />
              <span className="bench-sk bench-sk--l2" />
            </span>
            <span className="bench-sk bench-sk--q" />
          </li>
        ))}
      </ul>
    </div>
  );
}
