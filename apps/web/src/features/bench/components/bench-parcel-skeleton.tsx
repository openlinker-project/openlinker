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
import type { BenchWork } from '../api/bench-work.types';
import { BenchOrderHeader } from './bench-order-header';

export function BenchStageSkeleton({
  seed,
  onBack,
}: {
  readonly seed?: BenchWork;
  readonly onBack?: () => void;
}): ReactElement {
  const stage = useMessages('bench').stage;
  return (
    <>
      {seed === undefined ? null : (
        // The queue row's share of the real header, so nothing above the body moves when the parcel arrives.
        <BenchOrderHeader
          parcel={{
            orderId: seed.orderId,
            orderReference: seed.orderReference,
            channel: seed.channel ?? null,
            buyerName: seed.buyerName,
            isGiftOrder: seed.isGiftOrder ?? false,
            totalAmount: null,
            currency: null,
            dispatchByAt: seed.dispatchByAt,
          }}
          state="open"
          phone={false}
          onBack={onBack ?? ((): void => undefined)}
        />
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
    <>
      <div className="bench-box bench-skel" aria-busy="true" data-testid="bench-box-skeleton">
        <div className="bench-box__head">
          <p className="bench-qlabel">{stage.box.head}</p>
          <span className="bench-sk bench-sk--cnt" />
        </div>
        <div className="bench-box-progress" aria-hidden="true">
          {Array.from({ length: rows }, (_, index) => (
            <i key={index} />
          ))}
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
        <div className="bench-sys">
          <h3 className="bench-h">{stage.box.labelDoc}</h3>
          <div className="bench-skcards">
            <BenchCardSkeleton lines={3} />
            <BenchCardSkeleton lines={4} />
          </div>
        </div>
      </div>
    </>
  );
}

function BenchCardSkeleton({ lines }: { readonly lines: number }): ReactElement {
  return (
    <div className="bench-skcard" aria-hidden="true">
      <div className="bench-skcard__head">
        <span className="bench-sk bench-sk--t" />
        <span className="bench-sk bench-sk--chip2" />
      </div>
      <span className="bench-sk bench-sk--m1" />
      <span className="bench-sk bench-sk--s1" />
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className={`bench-sk ${index === lines - 1 ? 'bench-sk--m3' : 'bench-sk--m2'}`} />
      ))}
    </div>
  );
}
