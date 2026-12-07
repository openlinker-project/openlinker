/**
 * Pack-bench completion — the second, explicit act after a box closes
 *
 * A closed parcel says the ITEMS are right. Everything after that — the
 * label stuck on, the invoice inside, and eventually the box actually
 * leaving — was previously invisible, and a packer who forgot to print was
 * never told so. Industry practice (ShipHero's "Complete Order",
 * Brightpearl's `Packed` state before `Shipped`) treats that as its own
 * step, separate from printing. So does this: one control, offered only
 * once the box is closed and not yet marked done, with a real write behind
 * it — distinct from D18's rule, which is about the box's CONTENTS closing
 * with nothing to press, not about this later question.
 *
 * ## It says "off the bench", never "sent" or "labelled" — on PURPOSE
 *
 * A box the carrier refused a label for renders `BenchDocumentsPanel`'s own
 * "this box cannot go out" a few lines above this control. Wording that
 * claimed the box was labelled and on its way would be false there, and a
 * packer pressing the button would have just told the office something
 * untrue. `completedAt` records that the PACKER is finished with the box —
 * an honest fact whether the carrier ever gave it a label or not — never a
 * claim that it left the building. `BenchLabel.state === 'unavailable'` is
 * how the panel above tells the two apart; this control does not need to,
 * because its copy makes no claim either reading could falsify.
 *
 * ## Goes straight through when there is nothing to ask about
 *
 * The confirm only appears when a document that COULD have been printed
 * never was — `state === 'ready'` on the current documents read, and the
 * matching `*PrintedAt` on the parcel still `null`. A document that is
 * missing or not printable (an unavailable label included) is never named
 * here: there is nothing this bench could print for it, and asking about it
 * would send the packer looking for a control that does not exist. When
 * neither gap applies, pressing the button completes the parcel immediately.
 *
 * ## The confirm never blocks a packer who already printed elsewhere
 *
 * Its body offers the print action AND an "anyway" action that proceeds
 * regardless — a packer who printed from another terminal, or simply forgot,
 * must be able to finish in one more press rather than being stuck reading a
 * warning it cannot act on.
 *
 * ## Taking it back (#3415) is not the reopen
 *
 * A completion used to be a one-way door — `reopen` was the only route
 * back, and it UNPACKS the box, so a packer who marked the wrong parcel
 * done had to re-scan one that was already correct. The completed branch
 * below therefore offers its own, lighter control that clears `completedAt`
 * alone; every scan and the closed box stand untouched.
 *
 * @module apps/web/src/features/bench/components
 */
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';

import { useApiClient } from '../../../app/api/api-client-provider';
import { Alert } from '../../../shared/ui/alert';
import { BenchIcon } from './bench-icons';
import { Button } from '../../../shared/ui/button';
import { formatAbsoluteTime } from '../../../shared/format/format-date';
import type { BenchParcel } from '../api/bench-parcel.types';
import { benchQueryKeys } from '../api/bench-work.query-keys';
import { useBenchCompleteMutation } from '../hooks/use-bench-complete-mutation';
import { useBenchUndoCompletionMutation } from '../hooks/use-bench-undo-completion-mutation';
import { useBenchDocumentsQuery } from '../hooks/use-bench-documents-query';
import {
  completionPrintGaps,
  describeCompletionRefusal,
  describeUndoCompletionRefusal,
} from '../lib/bench-parcel-presentation';
import { interpolate, useMessages } from '../../../shared/i18n';
import { describeBenchParcel } from '../lib/bench-parcel-label';
import { printBlob } from '../lib/bench-print';
import { useBenchSettings } from '../lib/bench-settings';
import { useBenchWorkQuery } from '../hooks/use-bench-work-query';
import { BenchThumb } from './bench-thumb';
import { useBenchKeymap } from '../hooks/use-bench-keymap';
import { useToast } from '../../../shared/ui/toast-provider';
import { OrderNumber } from '../../orders';

export interface BenchCompletionPanelProps {
  readonly workId: string;
  /** The parcel AS RENDERED — its `version` is what a completion is sent against. */
  readonly parcel: BenchParcel;
  /**
   * Called once the parcel is genuinely finished: on `outcome === 'completed'`,
   * and on an `already-completed` refusal, which means the same thing arrived
   * a moment too late. Never called on `not-closed`, `version-conflict` or
   * `not-claimable-by-viewer` — those are reasons to stay and read the notice.
   */
  /**
   * `closed` is the closed box's own row (#4357): the large primary with its `G`
   * keycap, `trailing` (reopen) right after it and the hint on the same row.
   */
  readonly variant?: 'stacked' | 'closed';
  readonly trailing?: ReactNode;
  /** The company's "done check" (#4394): `none` never asks about unprinted papers. */
  readonly doneCheck?: string;
  /** `stay` | `nextMine` | `nextFree`: what the hint says happens after "done". */
  readonly afterDone?: string;
  /** Called once the parcel was marked done by THIS press (not on a stale refusal). */
  readonly onCompleted?: () => void;
  /** Leaves the finished parcel for the list (the closed row's primary once it is done). */
  readonly onBack?: () => void;
  /** Opens another parcel (the "next on the list" link). */
  readonly onOpenParcel?: (workId: string) => void;
}

/** How long the finished box stays before the bench moves on to the next parcel and raises the toast (the mockup's 900 ms). */
const MOVE_ON_DELAY_MS = 900;

export function BenchCompletionPanel({
  workId,
  parcel,
  variant = 'stacked',
  trailing = null,
  doneCheck = 'printed',
  afterDone = 'stay',
  onCompleted,
  onBack,
  onOpenParcel,
}: BenchCompletionPanelProps): ReactElement {
  const apiClient = useApiClient();
  const [settings] = useBenchSettings();
  const copy = useMessages('bench').parcel.completion;
  const queryClient = useQueryClient();
  const documents = useBenchDocumentsQuery(workId);
  const complete = useBenchCompleteMutation();
  const stageCopy = useMessages('bench').stage.closed;
  const parcelRefCopy = useMessages('bench').parcelRef;
  const { showToast } = useToast();
  // `G` marks the box done through the same handler as the button (and its
  // print check); registered before the completed branch returns.
  const primaryRef = useRef<() => void>(() => undefined);
  useBenchKeymap(
    {
      g: () => {
        primaryRef.current();
      },
    },
    parcel.completedAt === null
  );
  const undoCompletion = useBenchUndoCompletionMutation();
  const workQuery = useBenchWorkQuery();
  // The mock's "next on the list": the first parcel still to pack that this packer may open.
  const nextWork =
    workQuery.data?.works.find(
      (work) =>
        work.workId !== workId &&
        work.state === 'packable' &&
        work.completedAt === null &&
        work.claimable
    ) ?? null;

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);

  if (parcel.completedAt !== null) {
    // Offered ONLY here — a completed box is the sole state this control
    // means anything for. Pressing it clears `completedAt` alone (never
    // touching a scan), so on success the parcel re-renders below this
    // branch's own guard and the ordinary completion action reappears.
    const runUndo = (): void => {
      setUndoNotice(null);
      undoCompletion.mutate(
        { workId, expectedVersion: parcel.version },
        {
          onSuccess: (result) => {
            // `result.parcel` already replaced the cache (the mutation
            // hook's own `setQueryData`), so a real `undone` falls straight
            // out of this branch on the next render — nothing left to do
            // here but let a refusal speak.
            if (result.outcome === 'undone') return;
            setUndoNotice(describeUndoCompletionRefusal(result.reason));
          },
          onError: () => {
            setUndoNotice(copy.undoFailed);
          },
        }
      );
    };

    if (variant === 'closed' && onBack !== undefined) {
      const first = nextWork?.items[0];
      const second = nextWork?.items[1];
      return (
        <div className="bench-parcel__completion bench-parcel__completion--acts" data-testid="bench-parcel-completed">
          <button
            type="button"
            className="bench-btn bench-btn--primary bench-btn--lg"
            onClick={onBack}
            data-testid="bench-parcel-back-action"
          >
            {stageCopy.backList}
          </button>
          {nextWork === null ? null : (
            <span className="bench-done-next">
              <BenchThumb className="bench-plinth bench-done-next__plinth" imageUrl={first?.imageUrl ?? null} name={first?.name ?? null} />
              {second === undefined ? null : (
                <BenchThumb className="bench-plinth bench-done-next__plinth" imageUrl={second.imageUrl} name={second.name} />
              )}
              <span className="bench-done-next__text">
                {stageCopy.nextOnList}{' '}
                <button
                  type="button"
                  className="bench-link"
                  onClick={() => {
                    onOpenParcel?.(nextWork.workId);
                  }}
                >
                  <OrderNumber value={nextWork.orderReference} />
                  {nextWork.buyerName === null ? null : <> {nextWork.buyerName}</>} ·{' '}
                  {nextWork.unitsToVerify} {nextWork.unitsToVerify === 1 ? stageCopy.unitShort : stageCopy.unitsShort}
                </button>
              </span>
            </span>
          )}
          <button
            type="button"
            className="bench-link"
            disabled={undoCompletion.isPending}
            onClick={runUndo}
            data-testid="bench-parcel-undo-completion-action"
          >
            {stageCopy.undoDone}
          </button>
          {undoNotice === null ? null : <Alert tone="warning">{undoNotice}</Alert>}
        </div>
      );
    }

    return (
      <div className="bench-parcel__completion">
        <p className="bench-parcel__completion-done" data-testid="bench-parcel-completed">
          {interpolate(copy.doneNotice, { time: formatAbsoluteTime(parcel.completedAt) })}
        </p>
        {undoNotice === null ? null : <Alert tone="warning">{undoNotice}</Alert>}
        <Button
          tone="secondary"
          disabled={undoCompletion.isPending}
          onClick={runUndo}
          data-testid="bench-parcel-undo-completion-action"
        >
          {copy.undoAction}
        </Button>
        <p className="bench-parcel__completion-hint">{copy.undoHint}</p>
      </div>
    );
  }

  const gaps = completionPrintGaps(parcel, documents.data);
  // In a browser print dialog nothing can say whether paper came out, so "done" asks even when the company
  // switched the print check off; only a kiosk bench with the check off completes without asking (mock rule).
  const hasGap =
    (doneCheck !== 'none' || settings.printMode === 'dialog') &&
    (gaps.invoiceUnprinted || gaps.labelUnprinted || gaps.slipUnprinted);

  const runCompletion = (): void => {
    setNotice(null);
    complete.mutate(
      { workId, expectedVersion: parcel.version },
      {
        onSuccess: (result) => {
          if (result.outcome === 'completed') {
            // Staying on the finished box already offers "Undo" in place; the
            // mock raises the toast only when the bench moves on to another parcel.
            const staysHere = afterDone === 'stay' && variant === 'closed';
            const moveOn = (): void => {
              onCompleted?.();
              if (staysHere) return;
              showToast({
                tone: 'success',
                variant: 'bench',
                description: interpolate(stageCopy.toast, {
                  parcel: describeBenchParcel(parcelRefCopy, parcel.orderReference, parcel.buyerName, {
                    capitalise: true,
                  }),
                }),
                action: {
                  label: stageCopy.toastUndo,
                  onClick: () => {
                    undoCompletion.mutate({ workId, expectedVersion: result.parcel.version });
                  },
                },
              });
            };
            // The mock leaves the finished box on screen for a beat before the bench moves on.
            if (staysHere) moveOn();
            else window.setTimeout(moveOn, MOVE_ON_DELAY_MS);
            return;
          }
          if (result.reason === 'already-completed') {
            // The pane STAYS OPEN on the completed state. It used to call
            // `onCompleted`, wired straight to `onClose`, so the parcel shut
            // the moment it was marked done - and once #3415 gave a
            // completion a way back, that closed the pane on the very success
            // that would otherwise render "Take this back", making the undo
            // unreachable: `groupBenchWork` drops a completed row from both
            // rail sections, and "Packed today" is a read-only log that
            // cannot be opened. So there was no second route in.
            //
            // Nothing needs doing here now: the mutation hook already wrote
            // the fresh parcel into the cache, so this panel re-renders into
            // its completed branch on its own. The packer leaves by picking
            // their next parcel, which replaces the pane anyway.
            return;
          }
          // A refusal is a 200 carrying its own reason, never an error — the
          // parcel returned with it already replaced the cache (the mutation
          // hook's own `setQueryData`), so the surface is already showing the
          // fresh state a `version-conflict` asked the packer to re-read.
          setNotice(describeCompletionRefusal(result.reason));
        },
        onError: () => {
          setNotice(copy.failed);
        },
      }
    );
  };

  const handlePrimaryClick = (): void => {
    if (hasGap) {
      setPrintError(null);
      setConfirmOpen(true);
      return;
    }
    runCompletion();
  };

  primaryRef.current = handlePrimaryClick;

  // Both prints re-read the PARCEL afterwards — not just the documents —
  // because `*PrintedAt` lives on the parcel and is what this panel's own gap
  // check reads. Without it, printing from inside this dialog would leave the
  // dialog telling the packer to print something it just printed.
  const refreshAfterPrint = (): void => {
    void queryClient.invalidateQueries({ queryKey: benchQueryKeys.parcel(workId) });
  };

  const printInvoice = (): void => {
    setPrintError(null);
    void apiClient.bench
      .downloadInvoice(workId)
      .then((blob) => {
        if (printBlob(blob)) refreshAfterPrint();
        else setPrintError(copy.printFailed);
      })
      .catch(() => {
        setPrintError(copy.printFailed);
      });
  };

  const printSlip = (): void => {
    setPrintError(null);
    void apiClient.bench
      .downloadPackingSlip(workId)
      .then((blob) => {
        if (printBlob(blob)) refreshAfterPrint();
        else setPrintError(copy.printFailed);
      })
      .catch(() => {
        setPrintError(copy.printFailed);
      });
  };

  const printLabel = (): void => {
    setPrintError(null);
    const shipmentId = documents.data?.label.shipmentId ?? null;
    if (shipmentId === null) {
      setPrintError(copy.printFailed);
      return;
    }
    // Through the WORK, never the shipment id — this is the route that
    // stamps the print (#3340), which is what this panel's own gap check
    // reads after `refreshAfterPrint()`.
    void apiClient.bench
      .downloadLabel(workId)
      .then((blob) => {
        if (printBlob(blob)) refreshAfterPrint();
        else setPrintError(copy.printFailed);
      })
      .catch(() => {
        setPrintError(copy.printFailed);
      });
  };

  const closedRow = variant === 'closed';

  return (
    <div
      className={`bench-parcel__completion${closedRow ? ' bench-parcel__completion--acts' : ''}`}
    >
      {notice === null ? null : <Alert tone="warning">{notice}</Alert>}
      {closedRow ? (
        <>
          <button
            type="button"
            className="bench-btn bench-btn--primary bench-btn--lg"
            disabled={complete.isPending}
            onClick={handlePrimaryClick}
            data-testid="bench-parcel-complete-action"
          >
            {copy.action}
            <kbd className="bench-kbd">G</kbd>
          </button>
          {trailing}
          <span className="bench-fine">
            {afterDone === 'nextMine'
              ? stageCopy.nextMine
              : afterDone === 'nextFree'
                ? stageCopy.nextFree
                : stageCopy.nextStay}
          </span>
        </>
      ) : (
        <>
          <Button
            tone="primary"
            disabled={complete.isPending}
            onClick={handlePrimaryClick}
            data-testid="bench-parcel-complete-action"
          >
            {copy.action}
          </Button>
          <p className="bench-parcel__completion-hint">{stageCopy.nextStay}</p>
        </>
      )}

      {confirmOpen ? (
        createPortal(
          <div
            className="bench-scrim bench-scrim--confirm"
            onClick={() => {
              setConfirmOpen(false);
            }}
          >
            <div
              className="bench-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="bench-ask-title"
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              <div className="bench-dialog__head">
                <h2 id="bench-ask-title">{copy.confirmTitle}</h2>
              </div>
              <div className="bench-confirm-list">
                {gaps.labelUnprinted ? (
                  <p className="bench-dlg-msg">
                    <span>{copy.confirmBodyLabel}</span>
                    <BenchPrintButton label={copy.printLabelAction} onPrint={printLabel} />
                  </p>
                ) : null}
                {gaps.invoiceUnprinted ? (
                  <p className="bench-dlg-msg">
                    <span>{copy.confirmBodyInvoice}</span>
                    <BenchPrintButton label={copy.printInvoiceAction} onPrint={printInvoice} />
                  </p>
                ) : null}
                {gaps.slipUnprinted ? (
                  <p className="bench-dlg-msg">
                    <span>{copy.confirmBodySlip}</span>
                    <BenchPrintButton label={copy.printSlipAction} onPrint={printSlip} />
                  </p>
                ) : null}
              </div>
              {!gaps.labelUnprinted && !gaps.invoiceUnprinted && !gaps.slipUnprinted ? (
                <p className="bench-fine">{copy.confirmBodyNoneLeft}</p>
              ) : null}
              {printError === null ? null : (
                <p className="bench-dlg-msg bench-dlg-msg--err" role="alert">
                  <BenchIcon.Alert size={16} />
                  <span>{printError}</span>
                </p>
              )}
              <p className="bench-fine">{copy.confirmHint}</p>
              <div className="bench-dialog__foot">
                <button
                  type="button"
                  className="bench-btn bench-btn--ghost"
                  onClick={() => {
                    setConfirmOpen(false);
                  }}
                >
                  {copy.cancelAction}
                </button>
                <button
                  type="button"
                  className="bench-btn bench-btn--primary"
                  disabled={complete.isPending}
                  onClick={() => {
                    setConfirmOpen(false);
                    runCompletion();
                  }}
                >
                  {copy.confirmAction}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      ) : null}
    </div>
  );
}

/** A print action that says it went out, as the mockup's rows do, instead of vanishing. */
function BenchPrintButton({
  label,
  onPrint,
}: {
  readonly label: string;
  readonly onPrint: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      className="bench-btn bench-btn--quiet"
      onClick={onPrint}
    >
      <BenchIcon.Printer size={15} />
      {label}
    </button>
  );
}
