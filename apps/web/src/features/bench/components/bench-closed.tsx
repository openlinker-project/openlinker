/**
 * The closed box (#4356, #4357)
 *
 * Says, in one glance, what to stick on and what to put in: a carton, a title by
 * the label's and document's state, one fixed label slot (so nothing moves when
 * the label arrives), the packer's three tasks, and then the two acts - mark
 * done (`G`) and reopen (with a danger confirm). The label and document cards
 * themselves live in the box column, which is also the one place that offers
 * Change size.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { useIsAdmin, useIsPackerSession } from '../../../shared/auth/use-permission';
import { useSession } from '../../../shared/auth/use-session';
import { isOfficeRole, toCardRole } from '../../../shared/types/card-role.types';
import { usePlatform, usePlatforms } from '../../../shared/plugins';
import { benchChipChannel } from '../lib/bench-chip-channel';
import { PlatformChip } from '../../../shared/ui';
import { ConnectionChip, useConnectionsQuery } from '../../connections';
import { ShippingNoticeList } from '../../orders';
import { LabelPreview, resolveShipmentCarrierName } from '../../shipments';
import { useBenchLabelPreviewQuery } from '../hooks/use-bench-label-preview-query';
import { toNoticeRows } from '../lib/bench-notice-rows';
import { Alert } from '@openlinker/ui';
import { BenchConfirm } from './bench-confirm';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import type { BenchParcel } from '../api/bench-parcel.types';
import { benchQueryKeys } from '../api/bench-work.query-keys';
import { useBenchReplaceVoid, useBenchStageAnswer } from '../hooks/bench-open-box-context';
import { useBenchKeymap } from '../hooks/use-bench-keymap';
import { makeAnswer } from '../lib/bench-answer';
import { playScanSound } from '../lib/bench-scan-sound';
import { BenchAnswerRow } from './bench-answer-row';
import { useBenchDocumentsQuery } from '../hooks/use-bench-documents-query';
import { printBlob } from '../lib/bench-print';
import { useBenchSettings } from '../lib/bench-settings';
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
  /** The company's packing rules for this parcel (#4394). */
  readonly doneCheck?: string;
  readonly afterDone?: string;
  readonly onCompleted?: () => void;
  readonly onBack?: () => void;
  readonly onOpenParcel?: (workId: string) => void;
}

function Dot({ tone }: { readonly tone: 'ok' | 'wait' | 'warn' | 'off' }): ReactElement {
  return <i className={`bench-dot bench-dot--${tone}`} />;
}

// The carton is drawn back to front so every filled face hides what is behind it: the open
// mouth, the back flap, the walls, the front flap, then the tape and the label on top. The two
// flaps hinge on opposite top edges and meet on the seam the tape runs along. The closing
// motion lives in CSS keyframes (transform and opacity only); the resting state of every part
// is the closed, taped and labelled box, which is all reduced motion shows.
function Carton({ onReplay }: { readonly onReplay: () => void }): ReactElement {
  return (
    <svg
      className="bench-carton"
      viewBox="0 0 140 120"
      aria-hidden="true"
      // Decorative replay: keep focus where it is (the scan field), so a click never steals it.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onReplay}
    >
      <path className="bench-carton__mouth" d="M20 50 L70 32 L120 50 L70 68 Z" />
      <path className="bench-carton__inner" d="M70 32 L70 68" />
      <path className="bench-carton__flap bench-carton__flap--back" d="M70 32 L120 50 L95 59 L45 41 Z" />
      <path className="bench-carton__wall" d="M20 50 L70 68 L70 116 L20 98 Z" />
      <path className="bench-carton__wall" d="M70 68 L120 50 L120 98 L70 116 Z" />
      <path className="bench-carton__flap bench-carton__flap--front" d="M20 50 L70 68 L95 59 L45 41 Z" />
      <path className="bench-carton__tape" d="M41.75 42.17 L48.25 39.83 L98.25 57.83 L91.75 60.17 Z" />
      <path className="bench-carton__wrap" d="M91.75 60.17 L98.25 57.83 L98.25 67.83 L91.75 70.17 Z" />
      {/* The label, stuck on the front wall once the tape is on: drawn on the wall's own slant. */}
      <path className="bench-carton__label" d="M81 78.4 L109 68.4 L109 87.6 L81 97.6 Z" />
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
  doneCheck,
  afterDone,
  onCompleted,
  onBack,
  onOpenParcel,
}: BenchClosedProps): ReactElement {
  const plural = usePlural();
  const copy = useMessages('bench').stage.closed;
  const answerCopy = useMessages('bench').stage.answer;
  const documents = useBenchDocumentsQuery(workId).data;
  const [voidAcknowledged, setVoidAcknowledged] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  // Bumping the key remounts the carton, which restarts its closing loop from the first frame.
  const [cartonRun, setCartonRun] = useState(0);
  const [sent, setSent] = useState<{ readonly label: boolean; readonly doc: boolean; readonly slip: boolean }>({
    label: false,
    doc: false,
    slip: false,
  });
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [stageAnswer, setStageAnswer] = useBenchStageAnswer();
  // The answer belongs to this box: it must not outlive it.
  const [replaceVoid, setReplaceVoid] = useBenchReplaceVoid();
  useEffect(
    () => () => {
      setStageAnswer(null);
      setReplaceVoid(null);
    },
    [setStageAnswer, setReplaceVoid]
  );
  const label = documents?.label;
  const card = documents === undefined ? null : describeBenchDocumentCard(documents);
  const completed = parcel.completedAt !== null;
  const salesDoc = documents?.document ?? null;
  const platforms = usePlatforms();
  const documentPlatform = usePlatform(
    card?.kind === 'receipt-made' ? (card.platformType ?? undefined) : (salesDoc?.platformType ?? undefined)
  );

  const voided = label?.state === 'voided' || replaceVoid !== null;
  const voidState = replaceVoid ?? label?.voidState;
  const labelLive = label?.state === 'ready' && replaceVoid === null;
  const closedAt =
    parcel.closedAt === null
      ? ''
      : new Date(parcel.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  const shopLabel = parcel.route?.processorKind === 'omp_fulfilled' && parcel.route.fromRule;
  const gift = parcel.isGiftOrder === true;
  const title = completed
    ? copy.done
    : voided
      ? voidState === 'confirmed'
        ? copy.voidConfirmed
        : copy.voidDoubt
      : label?.state === 'unavailable'
        ? copy.failed
        : label?.state === 'none'
          ? shopLabel
            ? interpolate(copy.shop, { name: parcel.route?.processorName ?? copy.theShop })
            : copy.dispatch
          : label?.state === 'pending'
            ? copy.pending
            : gift
              ? copy.titleGift
              : card?.kind === 'invoice-ready'
                ? copy.invoice
                : copy.label;

  const labelWord =
    label === undefined
      ? ''
      : labelLive
        ? copy.labelReadyWord
        : label.state === 'pending'
          ? copy.labelPending
          : voided
            ? copy.labelVoid
            : label.state === 'unavailable'
              ? copy.labelFailed
              : copy.labelNone;
  const printFailed = (): void => {
    playScanSound('failed');
    setStageAnswer(makeAnswer('warn', 'Printer', answerCopy.printFailedTitle, answerCopy.printFailedSub));
  };
  const printFlow = (
    key: 'label' | 'doc' | 'slip',
    download: (id: string) => Promise<Blob>
  ): void => {
    void download(workId)
      .then((blob) => {
        if (!printBlob(blob)) {
          printFailed();
          return;
        }
        setSent((s) => ({ ...s, [key]: true }));
        void queryClient.invalidateQueries({ queryKey: benchQueryKeys.parcel(workId) });
      })
      .catch(printFailed);
  };
  const printAction = (
    key: 'label' | 'doc' | 'slip',
    download: (id: string) => Promise<Blob>
  ): ReactNode => {
    const stamp =
      key === 'label' ? parcel.labelPrintedAt : key === 'slip' ? (parcel.slipPrintedAt ?? null) : parcel.invoicePrintedAt;
    const printed = sent[key] || stamp !== null;
    if (!canWrite) return printed ? copy.sentToPrint : null;
    return printed ? (
      <span className="bench-printsent">
        {copy.sentToPrint}{' '}
        <button type="button" className="bench-link" onClick={() => { printFlow(key, download); }}>
          {copy.printAgain}
        </button>
      </span>
    ) : (
      <button type="button" className="bench-link" onClick={() => { printFlow(key, download); }}>
        <BenchIcon.Printer size={14} />
        {copy.printAction}
      </button>
    );
  };
  const labelPrinted = sent.label || parcel.labelPrintedAt !== null;
  const labelPreview = useBenchLabelPreviewQuery(workId, label?.shipmentId ?? null, labelLive);
  // The connection's own name first, as the label card beside it says it; the carrier code is the fallback.
  // A broker connection names the real carrier first (#4501).
  const labelPlatform = usePlatform(label?.carrierPlatformType ?? undefined);
  const labelChipName =
    labelPlatform?.isShippingBroker === true && label?.carrier
      ? resolveShipmentCarrierName({
          carrier: label.carrier,
          connectionName: parcel.route?.processorName ?? null,
          broker: true,
        })
      : (parcel.route?.processorName ?? label?.carrier ?? null);
  // A packer is not told which connection works on the parcel (#4667).
  const packer = useIsPackerSession();
  const connectionsQuery = useConnectionsQuery();
  // The document's own connection, named as the operator named it (the mock's "Kasa online"); the platform
  // chip is the fallback when the record carries no connection id.
  const docConnectionId = documents?.document?.connectionId ?? null;
  const docChip = (
    platformType: string | null
  ): ReactNode =>
    packer || platformType === null ? null : docConnectionId !== null ? (
      <ConnectionChip
        connectionId={docConnectionId}
        name={salesDoc?.connectionName ?? connectionsQuery.data?.find((c) => c.id === docConnectionId)?.name ?? null}
        loading={connectionsQuery.isLoading}
        channel={benchChipChannel(platforms, platformType)}
      />
    ) : (
      <PlatformChip platform={platformType} name={documentPlatform?.displayName ?? platformType} />
    );

  // Auto-print (#4359): once per paper per mounted box, only for what this bench switched
  // on, and only for what the box would print by hand (a gift never prints the document).
  const [settings] = useBenchSettings();
  const autoDone = useRef({ label: false, doc: false, slip: false });
  useEffect(() => {
    if (completed || documents === undefined || !canWrite) return;
    if (settings.autoPrint.label && labelLive && !labelPrinted && !autoDone.current.label) {
      autoDone.current.label = true;
      printFlow('label', (id) => apiClient.bench.downloadLabel(id));
    }
    const docPrintable =
      card?.kind === 'invoice-ready' || (card?.kind === 'receipt-made' && card.handover === 'document');
    if (
      settings.autoPrint.document &&
      !gift &&
      docPrintable &&
      !(sent.doc || parcel.invoicePrintedAt !== null) &&
      !autoDone.current.doc
    ) {
      autoDone.current.doc = true;
      printFlow(
        'doc',
        card?.kind === 'invoice-ready'
          ? (id) => apiClient.bench.downloadInvoice(id)
          : (id) => apiClient.bench.downloadReceipt(id)
      );
    }
    if (
      settings.autoPrint.slip &&
      gift &&
      documents.slip?.state === 'ready' &&
      !(sent.slip || parcel.slipPrintedAt != null) &&
      !autoDone.current.slip
    ) {
      autoDone.current.slip = true;
      printFlow('slip', (id) => apiClient.bench.downloadPackingSlip(id));
    }
    // printFlow and the derived flags change identity every render; the refs above make a repeat harmless.
  }, [settings, documents, completed, canWrite, labelPrinted]);

  // P prints every paper still to print (the mock's "print all").
  useBenchKeymap(
    {
      p: () => {
        if (labelLive && !labelPrinted) {
          printFlow('label', (id) => apiClient.bench.downloadLabel(id));
        }
        if (gift) {
          if (documents?.slip?.state === 'ready' && !(sent.slip || parcel.slipPrintedAt != null)) {
            printFlow('slip', (id) => apiClient.bench.downloadPackingSlip(id));
          }
        } else if (
          (card?.kind === 'invoice-ready' || (card?.kind === 'receipt-made' && card.handover === 'document')) &&
          !(sent.doc || parcel.invoicePrintedAt !== null)
        ) {
          printFlow(
            'doc',
            card.kind === 'invoice-ready'
              ? (id) => apiClient.bench.downloadInvoice(id)
              : (id) => apiClient.bench.downloadReceipt(id)
          );
        }
      },
    },
    canWrite && !completed
  );

  const documentRow = ((): ReactElement => {
    if (card === null) {
      return (
        <li>
          <Dot tone="off" />
          {copy.docRow}
        </li>
      );
    }
    switch (card.kind) {
      case 'receipt-made':
        return (
          <li>
            <Dot tone="ok" />
            {copy.docReceiptMade}
            {docChip(card.platformType)}
            {card.documentReference === null ? null : <code>{card.documentReference}</code>}
            <span className="bench-list__r">
              {card.handover === 'document' ? printAction('doc', (id) => apiClient.bench.downloadReceipt(id)) : copy.receiptNothing}
            </span>
          </li>
        );
      case 'invoice-ready':
        return (
          <li>
            <Dot tone={sent.doc || parcel.invoicePrintedAt !== null ? 'ok' : 'wait'} />
            {copy.docInvoice}
            {docChip(salesDoc?.platformType ?? null)}
            {card.documentNumber === null ? null : <code>{card.documentNumber}</code>}
            <span className="bench-list__r">{printAction('doc', (id) => apiClient.bench.downloadInvoice(id))}</span>
          </li>
        );
      case 'invoice-link':
        return (
          <li>
            <Dot tone="wait" />
            {copy.docInvoice}
            {docChip(salesDoc?.platformType ?? null)}
            <span className="bench-list__r">
              <a className="bench-link" href={card.verificationUrl} target="_blank" rel="noreferrer">
                {copy.printOnline}
              </a>
            </span>
          </li>
        );
      case 'invoice-not-printable':
        return (
          <li>
            <Dot tone="off" />
            {copy.docInvoice}
            {docChip(salesDoc?.platformType ?? null)}
            <span className="bench-list__r">{copy.docNotPrintable}</span>
          </li>
        );
      case 'invoice-in-progress':
      case 'receipt-in-progress':
        return (
          <li>
            <Dot tone="warn" />
            {card.kind === 'invoice-in-progress' ? copy.docInvoice : copy.docReceipt}
            <span className="bench-list__r">{copy.docInProgress}</span>
          </li>
        );
      case 'invoice-rejected':
      case 'invoice-not-confirmed':
      case 'receipt-rejected':
      case 'receipt-not-confirmed':
        return (
          <li>
            <Dot tone="warn" />
            {card.kind.startsWith('invoice') ? copy.docInvoice : copy.docReceipt}
            <span className="bench-list__r">{copy.docOffice}</span>
          </li>
        );
      case 'missing':
      case 'unknown':
        return (
          <li>
            <Dot tone="off" />
            {copy.docRow}
            <span className="bench-list__r">{copy.docNoneOffice}</span>
          </li>
        );
    }
  })();

  // The shipping notice is office information: operators and admins only, never a packer or a viewer.
  const isAdmin = useIsAdmin();
  const { session } = useSession();
  const office = isOfficeRole(toCardRole(session.user?.role));
  const noticeRows = toNoticeRows(parcel);

  return (
    <section className={`bench-stage bench-closed${completed ? ' is-done' : ''}`} aria-labelledby="bench-closed-title" data-testid="bench-parcel-closed">
      <div className="bench-closed__hero">
        <Carton key={cartonRun} onReplay={() => setCartonRun((run) => run + 1)} />
        <div>
          <p className="bench-eyebrow bench-eyebrow--ok">
            <BenchIcon.Check size={14} />
            {completed ? copy.eyebrowDone : copy.eyebrow}
          </p>
          <h2 id="bench-closed-title">{title}</h2>
          <p className="bench-closed__sub">
            {parcel.packedByName == null
              ? plural(units, copy.sub, { time: closedAt })
              : plural(units, copy.subBy, { name: parcel.packedByName, time: closedAt })}
          </p>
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
          {labelLive ? (
            <button
              type="button"
              className={`bench-labbtn${labelPrinted ? ' is-printed' : ''}`}
              onClick={() => {
                printFlow('label', (id) => apiClient.bench.downloadLabel(id));
              }}
              disabled={!canWrite}
              aria-label={copy.printAction}
              data-testid="bench-label-slip"
            >
              <LabelPreview
                blob={labelPreview.blob}
                loading={labelPreview.isLoading}
                error={labelPreview.isError}
                carrier={label.carrier ?? ''}
                tracking={label.trackingNumber ?? ''}
              />
              <small className="bench-labbtn__act">
                <BenchIcon.Printer size={13} />
                {labelPrinted ? `${copy.sentToPrint} · ${copy.printAgain}` : copy.clickToPrint}
              </small>
            </button>
          ) : null}
          {label?.state === 'none' ? (
            <div className="bench-nolabel bench-nolabel--calm">
              <b>{shopLabel ? copy.slotShopTitle : copy.slotDispatchTitle}</b>
              <small>
                {shopLabel
                  ? interpolate(copy.slotShopBody, { name: parcel.route?.processorName ?? copy.theShop })
                  : parcel.route === null || parcel.route.processorKind === 'omp_fulfilled'
                    ? copy.slotNoCarrierBody
                    : parcel.route.processorAvailable
                      ? copy.slotDispatchBody
                      : copy.slotCarrierOffBody}
              </small>
            </div>
          ) : null}
          {label?.state === 'unavailable' ? (
            <div className="bench-nolabel">
              <b>{copy.slotFailedTitle}</b>
              <small>{copy.slotFailedBody}</small>
            </div>
          ) : null}
          {voided && !voidAcknowledged ? (
            <div className="bench-nolabel" role="alert">
              <b>{copy.noStick}</b>
              <small>{voidState === 'confirmed' ? copy.noStickBody : copy.noStickDoubtBody}</small>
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
              <Dot tone="ok" />
              {copy.goods}
              <span className="bench-list__r">
                {units} / {units}
              </span>
            </li>
            <li>
              <Dot tone={!labelLive ? 'warn' : labelPrinted ? 'ok' : 'wait'} />
              {copy.labelRow}
              {shopLabel && parcel.channel != null ? (
                // The shop ships this method, so the connection that owes the label is the sales channel.
                <ConnectionChip
                  connectionId={parcel.channel.connectionId}
                  name={parcel.channel.name}
                  channel={benchChipChannel(platforms, parcel.channel.platformType)}
                />
              ) : parcel.route !== null && parcel.route.processorKind === 'omp_fulfilled' ? null : labelChipName === null ? null : packer ? (
                <span className="cell-meta">{labelChipName}</span>
              ) : (
                <span className={parcel.route?.processorAvailable === false ? 'bench-chip-off' : undefined}>
                {label?.carrierConnectionId != null ? (
                  <ConnectionChip
                    connectionId={label.carrierConnectionId}
                    name={labelChipName}
                    channel={benchChipChannel(platforms, label.carrierPlatformType)}
                  />
                ) : (
                  <PlatformChip platform={label?.carrierPlatformType ?? null} name={labelChipName} />
                )}
                </span>
              )}
              <span className="bench-list__r">
                {labelLive
                  ? printAction('label', (id) => apiClient.bench.downloadLabel(id))
                  : label?.state === 'none' && shopLabel
                    ? copy.labelNoneShop
                    : labelWord}
              </span>
            </li>
            {gift ? (
              <>
                <li>
                  <Dot tone={sent.slip || parcel.slipPrintedAt != null ? 'ok' : 'wait'} />
                  {copy.slipRow}
                  <span className="bench-list__r">
                    {printAction('slip', (id) => apiClient.bench.downloadPackingSlip(id))}
                  </span>
                </li>
                <li className="bench-list__note">{copy.giftNoDoc}</li>
              </>
            ) : (
              documentRow
            )}
          </ul>
        </div>
        {/* Office information: a packer cannot act on a channel that refused the notice. */}
        {noticeRows.length === 0 || !office ? null : (
          <div className="bench-conns" data-testid="bench-shipping-notice">
            <ShippingNoticeList
              entries={noticeRows}
              showErrorDetail={isAdmin}
              awaitingLabel={label !== undefined && !labelLive && !shopLabel}
            />
          </div>
        )}
      </div>

      {canWrite ? (
        <div className="bench-closed__acts">
          <BenchCompletionPanel
            workId={workId}
            parcel={parcel}
            variant="closed"
            doneCheck={doneCheck}
            afterDone={afterDone}
            onCompleted={onCompleted}
            onBack={onBack}
            onOpenParcel={onOpenParcel}
            trailing={
              completed ? null : (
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
              )
            }
          />
        </div>
      ) : null}
      {reopenNotice === null ? null : <Alert tone="warning">{reopenNotice}</Alert>}

      <BenchAnswerRow answer={stageAnswer} pending={0} />

      <BenchConfirm
        open={confirmReopen}
        onOpenChange={setConfirmReopen}
        title={copy.reopenTitle}
        points={[interpolate(copy.reopenP1, { n: units }), copy.reopenP2, copy.reopenP3]}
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
