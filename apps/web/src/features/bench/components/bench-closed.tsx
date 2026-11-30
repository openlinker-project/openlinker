/**
 * The closed box (#4356, #4357)
 *
 * Says, in one glance, what to stick on and what to put in: a carton, a title by
 * the label's and document's state, one fixed label slot (so nothing moves when
 * the label arrives), the packer's three tasks, and then the two acts - mark
 * done (`G`) and reopen (with a danger confirm). The label and document cards
 * themselves live in the box column.
 *
 * The label image preview needs a route that renders the carrier PDF without
 * stamping `labelPrintedAt`; until that exists the slot says the label is ready
 * and the card beside it prints it.
 *
 * @module apps/web/src/features/bench/components
 */
import { useState, type ReactElement } from 'react';

import { Alert } from '../../../shared/ui/alert';
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { BenchParcel } from '../api/bench-parcel.types';
import { useBenchDocumentsQuery } from '../hooks/use-bench-documents-query';
import { describeBenchDocumentCard } from '../lib/bench-sales-document';
import { BenchCompletionPanel } from './bench-completion-panel';
import { BenchIcon } from './bench-icons';

export interface BenchClosedProps {
  readonly parcel: BenchParcel;
  readonly workId: string;
  readonly canWrite: boolean;
  readonly units: number;
  readonly onReopen: () => void;
  readonly reopening: boolean;
  readonly reopenNotice: string | null;
}

function Carton(): ReactElement {
  return (
    <svg className="bench-carton" viewBox="0 0 140 120" aria-hidden="true">
      <path className="bench-carton__body" d="M20 50 L70 32 L120 50 L120 98 L70 116 L20 98 Z" />
      <path className="bench-carton__body" d="M20 50 L70 68 L120 50 M70 68 L70 116" />
      <path className="bench-carton__flap bench-carton__flap--l" d="M20 50 L70 68 L52 84 L4 64 Z" />
      <path className="bench-carton__flap bench-carton__flap--r" d="M120 50 L70 68 L88 84 L136 64 Z" />
      <path className="bench-carton__tape" d="M45 41 L95 59" />
    </svg>
  );
}

export function BenchClosed({
  parcel,
  workId,
  canWrite,
  units,
  onReopen,
  reopening,
  reopenNotice,
}: BenchClosedProps): ReactElement {
  const copy = useMessages('bench').stage.closed;
  const documents = useBenchDocumentsQuery(workId).data;
  const [voidAcknowledged, setVoidAcknowledged] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);

  const label = documents?.label;
  const card = documents === undefined ? null : describeBenchDocumentCard(documents);
  const completed = parcel.completedAt !== null;
  const voided = label?.state === 'voided';
  const closedAt =
    parcel.closedAt === null
      ? ''
      : new Date(parcel.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  const shopLabel = parcel.route?.processorKind === 'omp_fulfilled';
  const title = completed
    ? copy.done
    : voided
      ? label.voidState === 'confirmed'
        ? copy.voidConfirmed
        : copy.voidDoubt
      : label?.state === 'unavailable'
        ? copy.failed
        : label?.state === 'none'
          ? shopLabel
            ? interpolate(copy.shop, { name: parcel.route?.processorName ?? '' })
            : copy.dispatch
          : label?.state === 'pending'
            ? copy.pending
            : card?.kind === 'invoice-ready'
              ? copy.invoice
              : copy.label;

  const labelWord =
    label === undefined
      ? ''
      : label.state === 'ready'
        ? copy.labelReadyWord
        : label.state === 'pending'
          ? copy.labelPending
          : voided
            ? copy.labelVoid
            : label.state === 'unavailable'
              ? copy.labelFailed
              : copy.labelNone;
  const docWord =
    card === null
      ? ''
      : card.kind === 'missing' || card.kind === 'unknown'
        ? copy.docNone
        : card.kind === 'invoice-in-progress' || card.kind === 'receipt-in-progress'
          ? copy.docInProgress
          : copy.docReady;

  return (
    <section className={`bench-stage bench-closed${completed ? ' is-done' : ''}`} aria-labelledby="bench-closed-title" data-testid="bench-parcel-closed">
      <div className="bench-closed__hero">
        <Carton />
        <div>
          <p className="bench-eyebrow bench-eyebrow--ok">
            <BenchIcon.Check size={14} />
            {completed ? copy.eyebrowDone : copy.eyebrow}
          </p>
          <h2 id="bench-closed-title">{title}</h2>
          <p className="bench-closed__sub">{interpolate(copy.sub, { units, time: closedAt })}</p>
        </div>
        <div className="bench-labslot">
          {label?.state === 'pending' ? (
            <div className="bench-slip bench-slip--wait" aria-live="polite" aria-busy="true">
              <span className="bench-labsk" aria-hidden="true">
                <i className="bench-labsk__top" />
                <i className="bench-labsk__bars" />
                <i className="bench-labsk__lines" />
                <i className="bench-labsk__foot" />
              </span>
              <small className="bench-slip__act">
                <span className="bench-spin" />
                {interpolate(copy.waitLabel, { carrier: label.carrier ?? '' })}
              </small>
            </div>
          ) : null}
          {label?.state === 'ready' ? (
            <div className="bench-nolabel bench-nolabel--calm">
              <b>{label.carrier ?? copy.labelRow}</b>
              <small>{copy.labelReady}</small>
              {label.trackingNumber === null ? null : <code>{label.trackingNumber}</code>}
            </div>
          ) : null}
          {voided && !voidAcknowledged ? (
            <div className="bench-nolabel" role="alert">
              <b>{copy.noStick}</b>
              <small>{copy.noStickBody}</small>
              <button
                type="button"
                className="bench-btn bench-btn--quiet"
                onClick={() => {
                  setVoidAcknowledged(true);
                }}
              >
                {copy.understood}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="bench-closed__cols">
        <div>
          <h3 className="bench-h">{copy.tasks}</h3>
          <ul className="bench-list">
            <li>
              <i className="bench-dot bench-dot--ok" />
              {copy.goods}
              <span className="bench-list__r">
                {units} / {units}
              </span>
            </li>
            <li>
              <i className={`bench-dot bench-dot--${label?.state === 'ready' ? 'ok' : 'warn'}`} />
              {copy.labelRow}
              <span className="bench-list__r">{labelWord}</span>
            </li>
            <li>
              <i className={`bench-dot bench-dot--${docWord === copy.docReady ? 'ok' : 'off'}`} />
              {copy.docRow}
              <span className="bench-list__r">{docWord}</span>
            </li>
          </ul>
        </div>
      </div>

      {canWrite ? (
        <div className="bench-closed__acts">
          <BenchCompletionPanel workId={workId} parcel={parcel} />
          {completed ? null : (
            <button
              type="button"
              className="bench-btn bench-btn--ghost"
              disabled={reopening}
              onClick={() => {
                setConfirmReopen(true);
              }}
            >
              <BenchIcon.Undo size={15} />
              {copy.reopenConfirm}
            </button>
          )}
        </div>
      ) : null}
      {reopenNotice === null ? null : <Alert tone="warning">{reopenNotice}</Alert>}

      <ConfirmDialog
        open={confirmReopen}
        onOpenChange={setConfirmReopen}
        title={copy.reopenTitle}
        description={copy.reopenBody}
        confirmLabel={copy.reopenConfirm}
        cancelLabel={copy.reopenCancel}
        tone="danger"
        onConfirm={() => {
          setConfirmReopen(false);
          onReopen();
        }}
      />
    </section>
  );
}
