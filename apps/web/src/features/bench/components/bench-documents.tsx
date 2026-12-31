/**
 * The paper that travels with the box (#2418, `W3b-5`, Surface F)
 *
 * What goes INSIDE the box, what goes ON it, and the one state where a finished
 * box cannot go out at all.
 *
 * ## The bench PRINTS; it never ISSUES (F1)
 *
 * Nothing here creates a document. Both papers were made earlier, away from this
 * bench, and the copy says so to the packer rather than leaving them to work it
 * out from the absence of a "create" button. That is also why a missing invoice
 * has no retry: there is nothing at a bench that could make one.
 *
 * ## A missing invoice NEVER blocks (F2/D17)
 *
 * It is named — in the sales-document vocabulary the rest of the product already
 * uses, resolved through `features/sales-documents`' own guarded map rather than
 * a second copy of it — and the box goes out. A tax-rate gap is an office
 * problem the packer cannot fix, and refusing to pack would pile boxes at a
 * bench while somebody hunts for an administrator. That is the shape of every
 * fail-closed gate that gets switched off within a week.
 *
 * ## Every document, in every status (#3647)
 *
 * The card is chosen by `describeBenchDocumentCard` from the order's sales
 * document of either kind: an invoice or a fiscal receipt, being made, made,
 * rejected or not confirmed. "No invoice was made" is reached only when no
 * document of any kind exists. A registered receipt's body and actions may be
 * replaced per integration through `platform.benchReceiptSection`; the badge,
 * top line and title stay the host's.
 *
 * ## Two mockup controls are deliberately NOT rendered
 *
 * Two of the mockup's controls are deliberately absent, for the same reason: a
 * control wired to nothing is worse than a missing one on a surface worked at
 * speed. *"Put the box on the problem shelf"* has no backend behind it —
 * nothing records a shelf. And *"Try the label again"* has nothing to retry: a
 * label that EXISTS is reported `ready`, where the Print control re-fetches
 * every time it is pressed, so this arm is reached only when none was ever
 * produced — and buying one needs the address and the box measurements, which
 * are deliberately not on this screen. The panel names the owner instead.
 *
 * A third one, *"Show camera preview"*, was briefly rendered anyway (#3420) on
 * the argument that copy beside it admitted it did nothing. It is gone. A
 * disclaimer does not make a dead control useful — the packer still reaches
 * for it, reads that it was never real, and has lost the second it took. The
 * rule the other two omissions follow has no exception.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useApiClient } from '../../../app/api/api-client-provider';
import { ApiError } from '../../../shared/api/api-error';
import { useIsPackerSession, useWriteAccess } from '../../../shared/auth/use-permission';
import { useSession } from '../../../shared/auth/use-session';
import { usePlatform, usePlatforms } from '../../../shared/plugins';
import { benchChipChannel } from '../lib/bench-chip-channel';
import { Alert, Button } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import { PlatformChip } from '../../../shared/ui';
import { isOfficeRole, toCardRole } from '../../../shared/types/card-role.types';
import { ConnectionChip, useConnectionsQuery } from '../../connections';
import { LabelCard } from '../../shipments';
import { SalesDocumentCard } from '../../sales-documents';
import { useDemoMode } from '../../system';
import type {
  BenchLabelReplaceResult,
  BenchParcelRoute,
} from '../api/bench-parcel.types';
import {
  useBenchDocumentsQuery,
  useBenchReceiptLinkQuery,
} from '../hooks/use-bench-documents-query';
import { toBenchSalesDocumentCardInput } from '../lib/to-sales-document-card-input';
import { toBenchLabelCardInput } from '../lib/to-label-card-input';
import { printBlob } from '../lib/bench-print';
import { describeBenchDocumentCard, type BenchDocumentCard } from '../lib/bench-sales-document';
import { useBenchChangeSize, useBenchReplaceVoid, useBenchStageAnswer } from '../hooks/bench-open-box-context';
import { makeAnswer } from '../lib/bench-answer';
import { playScanSound } from '../lib/bench-scan-sound';
import { BenchChangeParcelDialog } from './bench-change-parcel-dialog';

export interface BenchDocumentsPanelProps {
  readonly workId: string;
  /** Units verified into the box, for the unlabelled state's reassurance line. */
  readonly unitsPacked: number;
  /**
   * Whether the box is closed. The unlabelled block says "packed … and it is
   * closed", so it is true only of a closed box: on an open one a missing
   * label is not yet a problem at this bench, and the label card says so
   * instead (G03-6 found the block on a parcel at "0 of 1").
   */
  readonly closed: boolean;
  /**
   * Who ships this box (#3958), from the parcel read. Optional so a caller that
   * has no parcel to hand renders exactly as before; absent and `null` both
   * mean "route not known", and the card then says only what the shipment says.
   */
  readonly route?: BenchParcelRoute | null;
  /** The internal order id, for the office's "fix it in the order" link on a refused label (#4340). */
  readonly orderId?: string | null;
}

export function BenchDocumentsPanel({
  workId,
  closed,
  route = null,
  orderId = null,
}: BenchDocumentsPanelProps): ReactElement | null {
  const benchMessages = useMessages('bench');
  const shipmentsMessages = useMessages('shipments');
  const copy = benchMessages.parcel;
  const [labelPrinted, setLabelPrinted] = useState(false);
  const apiClient = useApiClient();
  const documents = useBenchDocumentsQuery(workId);
  const answerCopy = benchMessages.stage.answer;
  const [, setStageAnswer] = useBenchStageAnswer();
  const [, setReplaceVoid] = useBenchReplaceVoid();
  // A print that did not happen is said in the stage's answer row, like every other answer.
  const setPrintError = (message: string | null): void => {
    if (message === null) return;
    playScanSound('failed');
    setStageAnswer(
      message === copy.documents.printFailed
        ? makeAnswer('warn', 'Printer', answerCopy.printFailedTitle, answerCopy.printFailedSub)
        : makeAnswer('warn', 'Printer', message)
    );
  };
  // #3655 - Change size. `voidNotice` outlives the dialog and the label card:
  // after `cancelled-not-replaced` there is no card to hang it on.
  const [changeSizeOpen, setChangeSizeOpen] = useState(false);
  const changeSize = useBenchChangeSize();
  const seenChangeSizeRequest = useRef(changeSize.request);
  useEffect(() => {
    if (changeSize.request === seenChangeSizeRequest.current) return;
    seenChangeSizeRequest.current = changeSize.request;
    setChangeSizeOpen(true);
  }, [changeSize.request]);
  const [replaceOutcome, setReplaceOutcome] = useState<BenchLabelReplaceResult | null>(null);
  // `bench:write` with the real demo flag, as `bench-work-list.tsx` does: a demo
  // viewer sees Change size disabled under `ReadOnlyLock` rather than not at
  // all, so the capability is advertised (#1615).
  const demoMode = useDemoMode();
  const write = useWriteAccess('bench:write', demoMode);
  // On a closed box the stage's own label slot says it (the mock keeps the card quiet).
  const voidNotice =
    !closed &&
    documents.data?.label.state !== 'voided' && replaceOutcome?.outcome === 'cancelled-not-replaced'
      ? replaceOutcome.voidState === 'confirmed'
        ? { title: copy.changeSize.voidTitle, body: copy.changeSize.voidBody }
        : {
            title: copy.changeSize.voidDoubtTitle,
            body: copy.changeSize.voidDoubtBody,
          }
      : null;
  // #3404 — the signed-in PACKER's own binding, never the order's. `?? null`
  // rather than `undefined`: a session predating this field must read as
  // "unset" the same way an explicit clear does.
  const { session } = useSession();
  // A packer is not told which connection works on the parcel (#4667).
  const packer = useIsPackerSession();
  const stationLabel = session.user?.packStationLabel ?? null;

  const data = documents.data;
  const card: BenchDocumentCard | null = data === undefined ? null : describeBenchDocumentCard(data);
  const receiptMade = card?.kind === 'receipt-made' ? card : null;
  // Fetched as soon as the card offers the link, so "Open receipt" is a plain
  // link the browser opens directly (#3647).
  const receiptLink = useBenchReceiptLinkQuery(workId, {
    enabled: receiptMade?.handover === 'link',
  });
  const platforms = usePlatforms();
  const platform = usePlatform(receiptMade?.platformType ?? undefined);
  const [documentPrinted, setDocumentPrinted] = useState(false);
  const invoicePlatformType =
    data?.document?.kind === 'invoice' ? data.document.platformType : null;
  const invoicePlatform = usePlatform(invoicePlatformType ?? undefined);
  const ReceiptSection = platform?.benchReceiptSection ?? null;
  const connectionsQuery = useConnectionsQuery();
  const labelPlatform = usePlatform(data?.label.carrierPlatformType ?? undefined);

  if (data === undefined || card === null) return null;

  const label = data.label;
  const receiptLinkReading =
    receiptMade?.handover !== 'link'
      ? ('idle' as const)
      : receiptLink.data?.url !== undefined
        ? ('ready' as const)
        : receiptLink.isError && !receiptLink.isFetching
          ? ('failed' as const)
          : ('loading' as const);
  const documentInput = toBenchSalesDocumentCardInput({
    documents: data,
    role: toCardRole(session.user?.role),
    receiptLink: receiptLinkReading,
  });
  // The same neutral input the order page's label card is fed from (#4320).
  const cardRole = toCardRole(session.user?.role);
  const pickupPoint = label.pickupPoint ?? null;
  const baseLabelInput = toBenchLabelCardInput({
    label,
    route,
    closed,
    role: cardRole,
    pickupPoint: pickupPoint?.id ?? null,
    carrierBroker: labelPlatform?.isShippingBroker === true,
  });
  // The order page's own words for the point (#4340), so both cards name it alike.
  const pickupLabel =
    pickupPoint === null
      ? null
      : pickupPoint.method === 'pickup'
        ? shipmentsMessages.shipmentsTypes.shippingMethods.pickup
        : pickupPoint.method === 'paczkomat'
          ? shipmentsMessages.shipmentsTypes.shippingMethods.paczkomat
          : null;
  // Right after a Change size that voided the label and bought nothing, the
  // documents read can still say the old label is live (an in-doubt void leaves
  // the row as it was). The card must never offer to print it meanwhile.
  const labelInput =
    voidNotice !== null && replaceOutcome?.outcome === 'cancelled-not-replaced'
      ? {
          ...baseLabelInput,
          voidOutcome: replaceOutcome.voidState === 'confirmed' ? ('confirmed' as const) : ('in-doubt' as const),
        }
      : baseLabelInput;

  const print = (
    download: (id: string) => Promise<Blob>,
    onConflict: string = copy.documents.printFailed
  ): void => {
    void download(workId)
      .then((blob) => {
        if (!printBlob(blob)) setPrintError(copy.documents.printFailed);
      })
      .catch((error: unknown) => {
        // A 409 is the provider saying it has nothing to print - a statement
        // about the document, not a transient failure, so it is not "try again".
        setPrintError(
          error instanceof ApiError && error.isConflict()
            ? onConflict
            : copy.documents.printFailed
        );
      });
  };
  const printInvoice = (): void => {
    print(
      (id) => apiClient.bench.downloadInvoice(id),
      copy.documents.printNotAvailable
    );
  };
  const printReceipt = (): void => {
    print((id) => apiClient.bench.downloadReceipt(id));
  };
  const printLabel = (onFailure?: () => void): void => {
    if (label.shipmentId === null) {
      setPrintError(copy.documents.printFailed);
      return;
    }
    // Through the WORK, never the shipment id — this is the route that
    // stamps the print (#3340). `apiClient.shipments.downloadLabel` still
    // exists for every other caller of a shipment's label, but it does not.
    void apiClient.bench
      .downloadLabel(workId)
      .then((blob) => {
        if (!printBlob(blob)) setPrintError(copy.documents.printFailed);
        else setLabelPrinted(true);
      })
      .catch(() => {
        if (onFailure) onFailure();
        else setPrintError(copy.documents.printFailed);
      });
  };

  return (
    <section className="bench-documents" data-testid="bench-documents">
      {/* Never a success state: the old label is void (or, in doubt, may be)
          and nothing replaced it. */}
      {voidNotice === null ? null : (
        <Alert tone="warning" title={voidNotice.title} data-testid="bench-label-void">
          <p>{voidNotice.body}</p>
          <Button
            tone="secondary"
            className="bench-documents__touch"
            onClick={() => {
              setReplaceOutcome(null);
            }}
          >
            {copy.changeSize.voidDismiss}
          </Button>
        </Alert>
      )}

      {/* The mockup's `.docs`: the two papers side by side as cards, so a
          packer sees at a glance that one goes IN the box and one goes ON it.
          The grid takes 1 or 2 children — the label card is suppressed while
          the parcel is unlabelled, which has its own treatment above. */}
      <div className="bench-documents__cards">
      {/* ── The label: on the box. One shared card (#4323) decides every state
             from the same resolver the order page reads. ─────────────────── */}
      <LabelCard
        variant="bench"
        input={labelInput}
        failure={{
          carrierMessage: label.carrierMessage,
          providerCode: label.providerCode,
          redacted: label.carrierMessageRedacted,
        }}
        connection={
          labelInput.carrierName === null
            ? null
            : packer
              ? <span className="cell-meta">{labelInput.carrierName}</span>
            : label.carrierConnectionId != null
              ? (
                <ConnectionChip
                  connectionId={label.carrierConnectionId}
                  name={labelInput.carrierName}
                  channel={benchChipChannel(platforms, label.carrierPlatformType)}
                  floatReveal
                />
              )
              : <PlatformChip platform={label.carrierPlatformType ?? null} name={labelInput.carrierName} />
        }
        pickupLabel={pickupLabel}
        adminLink={
          orderId !== null && isOfficeRole(cardRole) ? (
            <Link className="status-card__link" to={`/orders/${encodeURIComponent(orderId)}`}>
              {shipmentsMessages.labelCard.bench.fixInOrder}
            </Link>
          ) : undefined
        }
        printed={labelPrinted}
        onPrint={() => {
          printLabel();
        }}
        changeSizeLabel={(label.parcelTemplates ?? []).length > 0 ? 'size' : 'dimensions'}
        changeSizeDisabled={write.demoReadOnly}
        onChangeSize={
          label.shipmentId !== null && write.visible
            ? () => {
                setChangeSizeOpen(true);
              }
            : undefined
        }
      />
      {/* ── The sales document: an invoice or a fiscal receipt. One shared
             card (#4327), decided by the same resolver the order page reads. ── */}
      <SalesDocumentCard
        variant="bench"
        input={documentInput}
        connection={
          packer ? null : data.document?.connectionId != null && documentInput.providerPlatformType !== null ? (
            <ConnectionChip
              connectionId={data.document.connectionId}
              name={data.document?.connectionName ?? connectionsQuery.data?.find((c) => c.id === data.document?.connectionId)?.name ?? null}
              loading={connectionsQuery.isLoading}
              channel={benchChipChannel(platforms, documentInput.providerPlatformType)}
              floatReveal
            />
          ) : receiptMade !== null && receiptMade.platformType !== null ? (
            <PlatformChip
              platform={receiptMade.platformType}
              name={platform?.displayName ?? receiptMade.platformType}
            />
          ) : documentInput.providerPlatformType === null ? null : (
            <PlatformChip
              platform={documentInput.providerPlatformType}
              name={invoicePlatform?.displayName ?? documentInput.providerPlatformType}
            />
          )
        }
        providerName={invoicePlatform?.displayName ?? null}
        printed={documentPrinted}
        onPrint={() => {
          if (documentInput.kind === 'fiscal-receipt') printReceipt();
          else printInvoice();
          setDocumentPrinted(true);
        }}
        receiptUrl={receiptLink.data?.url ?? null}
        onRetryReceiptLink={() => {
          void receiptLink.refetch();
        }}
        receiptSection={
          receiptMade === null || ReceiptSection === null
            ? null
            : (defaultBody: ReactNode): ReactNode => (
                <ReceiptSection
                  workId={workId}
                  documentReference={receiptMade.documentReference}
                  artefacts={receiptMade.artefacts}
                  defaultBody={defaultBody}
                />
              )
        }
      />

      </div>

      {/* The mockup's printer-binding line, made from the signed-in packer's
          own `packStationLabel` (#3404) — never this parcel's, never the
          order's. Rendered NOTHING when unset: an empty "Printing to —" line
          is noise at a touch screen, not reassurance. */}
      {stationLabel === null ? null : (
        <p className="bench-documents__printer" data-testid="bench-documents-printer">
          <span className="bench-documents__printer-dot" aria-hidden="true" />
          {interpolate(copy.documents.printingTo, { label: stationLabel })}
        </p>
      )}

      <BenchChangeParcelDialog
        workId={workId}
        open={changeSizeOpen}
        onOpenChange={setChangeSizeOpen}
        templates={label.parcelTemplates ?? []}
        currentTemplate={label.parcel?.template ?? null}
        currentTracking={label.trackingNumber}
        onResolved={(result) => {
          setChangeSizeOpen(false);
          setReplaceOutcome(result);
          setReplaceVoid(
            result.outcome === 'cancelled-not-replaced'
              ? result.voidState === 'confirmed'
                ? 'confirmed'
                : 'in-doubt'
              : null
          );
          if (result.outcome === 'replaced') {
            setStageAnswer(
              makeAnswer(
                'info',
                'Label',
                result.keptTemplate === null
                  ? copy.changeSize.replacedNotice
                  : interpolate(copy.changeSize.replacedKeptSizeNotice, { template: result.keptTemplate }),
                copy.changeSize.replacedSub
              )
            );
          } else {
            playScanSound('failed');
          }
        }}
      />

    </section>
  );
}
