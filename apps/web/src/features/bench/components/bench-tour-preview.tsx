/**
 * Bench tour preview (#4340)
 *
 * What the "pack bench" guide walks: the queue, one open parcel and its box,
 * drawn from the bench's own components over fixture data. Rendered by
 * `BenchPage` only while a guide is running on `/bench`, for every role with a
 * dashboard: a viewer has no bench of their own, and an admin's real bench may
 * have nothing open, so the guide never depends on live work.
 *
 * Nothing here reads or writes: no query, no scan bar, no claim, no presence.
 * The station is `inert`, so no control in it can be focused or clicked, and a
 * note says it is a preview (on a desk the layout puts it in the bar, since the
 * guide scrolls each stop to the top and a note above the station would slide
 * under the bar).
 *
 * @module apps/web/src/features/bench/components
 */
import { useMemo, type ReactElement } from 'react';

import { Alert } from '../../../shared/ui/alert';
import { useMessages } from '../../../shared/i18n';
import type { BenchParcelLine } from '../api/bench-parcel.types';
import type { BenchWork } from '../api/bench-work.types';
import { useBenchStationLayout } from '../hooks/use-bench-layout';
import { BenchBoxSide } from './bench-box-side';
import { BenchOrderHeader } from './bench-order-header';
import { BenchQueueRow } from './bench-queue-row';
import { BenchStage } from './bench-stage';

const HOUR_MS = 60 * 60 * 1000;
const NO_ATTRIBUTES: ReadonlySet<string> = new Set();

function previewLine(index: number, name: string, required: number, verified: number): BenchParcelLine {
  return {
    workLineId: `preview-line-${String(index)}`,
    productVariantId: `preview-variant-${String(index)}`,
    name,
    sku: `PV-${String(100 + index)}`,
    ean: null,
    gtin: null,
    requiredQuantity: required,
    verifiedQuantity: verified,
    imageUrl: null,
    attributes: null,
    binCode: null,
    weightGrams: null,
    lengthMm: null,
    widthMm: null,
    heightMm: null,
  };
}

function previewWork(index: number, name: string, now: number, dueInHours: number, state: string): BenchWork {
  return {
    workId: `preview-work-${String(index)}`,
    version: 1,
    orderId: `preview-order-${String(index)}`,
    orderReference: String(1040 + index),
    buyerName: null,
    dispatchByAt: new Date(now + dueInHours * HOUR_MS).toISOString(),
    parcelIndex: 1,
    parcelTotal: 1,
    lineCount: 1,
    items: [{ name, quantity: 1, imageUrl: null }],
    unitsToVerify: 1,
    state,
    holdReason: null,
    holdPlacedAt: null,
    expeditedAt: null,
    supportedActions: [],
    assignmentState: 'unassigned',
    claimable: false,
    completedAt: null,
    hasBuyerNote: false,
    buyerNoteAcknowledgedAt: null,
  };
}

/** The "this is a preview" note: in the bench's bar on a desk, above the bench otherwise. */
export function BenchTourPreviewNote(): ReactElement {
  const copy = useMessages('bench').tourPreview;
  return (
    <Alert tone="info" density="compact" title={copy.title} className="bench-tour-preview__note">
      {copy.body}
    </Alert>
  );
}

export function BenchTourPreview(): ReactElement {
  const benchCopy = useMessages('bench');
  const copy = benchCopy.tourPreview;
  const queueCopy = benchCopy.queue;
  const layout = useBenchStationLayout();
  const floating = layout === 'narrow' || layout === 'desk' || layout === 'wide';
  const now = useMemo(() => Date.now(), []);
  const [first, second, third] = [copy.product1, copy.product2, copy.product3];

  const lines = [previewLine(1, first, 2, 1), previewLine(2, second, 1, 0), previewLine(3, third, 1, 1)];
  const works = [
    previewWork(1, first, now, 2, 'packable'),
    previewWork(2, second, now, 5, 'packable'),
    previewWork(3, third, now, 26, 'packable'),
  ];
  const parcel = {
    orderReference: works[0].orderReference,
    buyerName: copy.buyerName,
    totalAmount: 189.9,
    currency: 'PLN',
    dispatchByAt: works[0].dispatchByAt,
  };
  const noop = (): void => undefined;

  const queue = (
    <div className="bench-queue" data-testid="bench-tour-preview-queue">
      <div className="bench-queue__head">
        <p className="bench-qlabel">{queueCopy.title}</p>
      </div>
      <div className="bench-qtabs" role="tablist">
        {(['assigned', 'free', 'hold'] as const).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={key === 'free'} className="bench-qtab">
            {queueCopy.tabs[key]}
            <span>{key === 'free' ? works.length : 0}</span>
          </button>
        ))}
      </div>
      <div className="bench-queue__list">
        {works.map((work, index) => (
          <BenchQueueRow
            key={work.workId}
            work={work}
            now={new Date(now)}
            active={index === 0}
            canClaim={false}
            canExpedite={false}
          />
        ))}
      </div>
    </div>
  );

  const box = (
    <BenchBoxSide
      workId={works[0].workId}
      lines={lines}
      activeId={lines[1].workLineId}
      distinguishingAttributes={NO_ATTRIBUTES}
      canConfirm={false}
      onConfirmLine={noop}
    />
  );

  const stage = (
    <section className={`bench-parcel bench-parcel--${layout}`} data-tour="bench-parcel">
      <BenchOrderHeader parcel={parcel} state="open" phone={layout === 'phone'} onBack={noop} now={new Date(now)} />
      <BenchStage
        line={lines[1]}
        lines={lines}
        distinguishingAttributes={NO_ATTRIBUTES}
        layout={layout}
        pending={0}
        offline={false}
      />
    </section>
  );

  return (
    <div className="bench-tour-preview" data-testid="bench-tour-preview">
      {floating ? null : <BenchTourPreviewNote />}
      <div className={`bench-station bench-station--${layout}`} inert>
        <div className={`bench-columns${floating ? ' has-box' : ' is-onecol'}`}>
          {floating ? (
            <aside className="bench-float bench-float--left" aria-label={benchCopy.station.queue} data-tour="bench-queue">
              {queue}
            </aside>
          ) : null}
          <main className="bench-center">
            <div className="bench-measure">
              {floating ? null : <div data-tour="bench-queue">{queue}</div>}
              {stage}
              {floating ? null : <div data-tour="bench-box">{box}</div>}
            </div>
          </main>
          {floating ? (
            <aside className="bench-float bench-float--right" aria-label={benchCopy.stage.box.head} data-tour="bench-box">
              {box}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
