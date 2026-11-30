/**
 * SalesDocumentCard
 *
 * The one card that says where an order's sales document stands, for the bench
 * (`variant="bench"`: print first, a state line, no office actions). Both
 * surfaces read the same `resolveSalesDocumentCardState`, so the bench and the
 * order page cannot name the same document in different states.
 *
 * The card decides nothing and fetches nothing: the host maps its data into a
 * `SalesDocumentCardInput` and passes what only it knows (the connection chip,
 * the receipt link, handlers). A receipt card says nothing about paper or the
 * box, and never that the buyer received the receipt: an artefact's disposition
 * is a hint, not evidence.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import type { ReactElement, ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import { interpolate } from '../../../shared/i18n/interpolate';
import { NoteIcon, StatusCard } from '../../../shared/ui';
import { resolveSalesDocumentCardState } from '../lib/sales-document-card-state';
import type {
  SalesDocumentCardInput,
  SalesDocumentCardState,
} from '../lib/sales-document-card-state.types';

type DocumentCardCopy = ReturnType<typeof useMessages<'sales-documents'>>['documentCard'];

export interface SalesDocumentCardProps {
  variant: 'bench';
  input: SalesDocumentCardInput;
  /** The issuing connection's chip; the host renders it. */
  connection?: ReactNode;
  /** The integration's display name, for "being issued in {provider}". */
  providerName?: string | null;
  /** Bench: this document's print was already sent from this bench. */
  printed?: boolean;
  onPrint?: () => void;
  /** Receipt: the link the handover opens, once fetched. */
  receiptUrl?: string | null;
  onRetryReceiptLink?: () => void;
  /** An admin-only fix-it link, rendered under the state. */
  adminLink?: ReactNode;
  /**
   * A registered receipt's plugin body: gets the host's neutral body and returns
   * what to show instead (the `benchReceiptSection` slot).
   */
  receiptSection?: ((defaultBody: ReactNode) => ReactNode) | null;
  className?: string;
}

const NOTE_ICON = <NoteIcon size={16} />;

function Line(props: {
  tone: 'ok' | 'off' | 'warn' | 'err';
  spin?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <p className={props.tone === 'err' ? 'status-card__state status-card__state--bad' : 'status-card__state'}>
      {props.spin ? (
        <span className="callout__spinner" aria-hidden="true" />
      ) : (
        <i className={`status-card__dot status-card__dot--${props.tone}`} aria-hidden="true" />
      )}
      {props.children}
    </p>
  );
}

function Fine(props: { children: ReactNode }): ReactElement {
  return <p className="status-card__fine">{props.children}</p>;
}

function titleFor(state: SalesDocumentCardState, copy: DocumentCardCopy): string {
  return state.noun === 'receipt'
    ? copy.title.receipt
    : state.noun === 'invoice'
      ? copy.title.invoice
      : copy.title.none;
}

function BenchBody(
  props: SalesDocumentCardProps & { state: SalesDocumentCardState; copy: DocumentCardCopy },
): ReactElement {
  const { state, copy, input } = props;
  const b = copy.bench;
  const number = input.documentNumber ?? '';
  const staff = input.role === 'operator' || input.role === 'admin';

  const printControl = (print: string): ReactElement =>
    props.printed === true ? (
      <span>
        {b.printed}{' '}
        <button type="button" className="status-card__link" onClick={props.onPrint}>
          {b.printAgain}
        </button>
      </span>
    ) : (
      <button type="button" className="status-card__link" onClick={props.onPrint}>
        {print}
      </button>
    );

  const keepPacking = (why: ReactNode, fine?: ReactNode, admin?: ReactNode): ReactElement => (
    <>
      <Line tone="warn">{b.keepPacking}</Line>
      <Fine>
        <b>{b.whyLabel}</b>
        {why}
      </Fine>
      {fine === undefined ? null : <Fine>{fine}</Fine>}
      {admin}
    </>
  );

  switch (state.stage) {
    case 'none':
      return keepPacking(`${b.noneWhy} ${b.noneNobody}`, undefined, props.adminLink);
    case 'unknown':
      return (
        <>
          <Line tone="off">{b.unknownState}</Line>
          <Fine>{b.unknownFine}</Fine>
        </>
      );
    case 'batch':
      return (
        <>
          <Line tone="off">{b.batchState}</Line>
          <Fine>
            <b>{b.whyLabel}</b>
            {b.batchWhy}
          </Fine>
        </>
      );
    case 'request':
      return (
        <>
          <Line tone="off">{b.requestState}</Line>
          <Fine>
            <b>{b.whyLabel}</b>
            {b.requestWhy}
          </Fine>
        </>
      );
    case 'blocked':
      return keepPacking(b.blockedWhy, b.blockedFine);
    case 'issuing':
      return (
        <Line tone="off" spin>
          {state.noun === 'receipt'
            ? b.issuingReceipt
            : props.providerName
              ? interpolate(b.issuingInvoice, { provider: props.providerName })
              : b.issuingInvoiceNoName}
        </Line>
      );
    case 'rejected':
      return (
        <>
          <Line tone="err">{state.noun === 'receipt' ? b.rejectedReceipt : b.rejectedInvoice}</Line>
          <Fine>
            {b.rejectedFine}
            {staff ? ` ${b.rejectedStaff}` : ''}
          </Fine>
        </>
      );
    case 'doubt':
      return (
        <>
          <Line tone="warn">{state.noun === 'receipt' ? b.doubtReceipt : b.doubtInvoice}</Line>
          <Fine>
            {state.noun === 'receipt' ? b.doubtReceiptFine : b.doubtInvoiceFine} {b.mentionOffice}
          </Fine>
        </>
      );
    case 'ksefRejected':
      return (
        <>
          <Line tone="err">{b.ksefRejected}</Line>
          <Fine>{b.rejectedFine}</Fine>
        </>
      );
    case 'waiting':
      return (
        <>
          <Line tone="off" spin>
            {b.invoice} <code>{number}</code> · {b.waitingKsef}
          </Line>
          <Fine>{b.waitingKsefFine}</Fine>
        </>
      );
    case 'link':
      return (
        <>
          <Line tone="ok">
            <code>{number}</code>
            <span className="status-card__right">{b.linkState}</span>
          </Line>
          <Fine>{b.linkFine}</Fine>
          {input.verificationUrl === null ? null : (
            <a
              className="status-card__link"
              href={input.verificationUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {b.openOnline}
            </a>
          )}
        </>
      );
    case 'notPrintable':
      return (
        <>
          <Line tone="off">
            {b.invoice} <code>{number}</code>
            <span className="status-card__right">{b.notPrintableState}</span>
          </Line>
          <Fine>{b.notPrintableFine}</Fine>
        </>
      );
    case 'issued':
      break;
  }

  // Issued: a receipt, or a printable invoice.
  if (state.noun === 'receipt') {
    const handover = state.handover;
    const defaultBody: ReactNode = (
      <>
        <Line tone="ok">
          {b.receiptIssued} <code>{number}</code>
          {handover === 'print' ? (
            <span className="status-card__right">{printControl(b.printReceipt)}</span>
          ) : null}
        </Line>
        {handover === 'link' ? (
          <>
            <Fine>{b.receiptLinkLead}</Fine>
            {props.receiptUrl == null ? null : (
              <a
                className="status-card__link"
                href={props.receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {b.openReceipt}
              </a>
            )}
          </>
        ) : null}
        {handover === 'linkWait' ? (
          <Fine>
            <span className="callout__spinner" aria-hidden="true" /> {b.linkWait}
          </Fine>
        ) : null}
        {handover === 'linkFail' ? (
          <Fine>
            {b.linkFail}{' '}
            <button type="button" className="status-card__link" onClick={props.onRetryReceiptLink}>
              {b.tryAgain}
            </button>
          </Fine>
        ) : null}
        {handover === 'noLink' || handover === null ? <Fine>{b.noLink}</Fine> : null}
      </>
    );
    return <>{props.receiptSection ? props.receiptSection(defaultBody) : defaultBody}</>;
  }

  return (
    <>
      {input.ksefNumber === null ? null : (
        <Fine>
          {b.ksefNumber} <code>{input.ksefNumber}</code>
        </Fine>
      )}
      <Line tone="ok">
        {b.invoice} <code>{number}</code>
        <span className="status-card__right">
          {input.gift ? b.notPrinted : printControl(b.print)}
        </span>
      </Line>
    </>
  );
}

export function SalesDocumentCard(props: SalesDocumentCardProps): ReactElement {
  const messages = useMessages('sales-documents');
  const copy = messages.documentCard;
  const state = resolveSalesDocumentCardState(props.input);
  const { input } = props;

  const known = state.stage !== 'none' && state.stage !== 'unknown';
  const providerSentence =
    input.providerPlatformType !== null && state.noun === 'invoice'
      ? (copy.provider as Record<string, string>)[input.providerPlatformType]
      : undefined;
  const showInside =
    state.noun === 'invoice' &&
    state.stage !== 'batch' &&
    state.stage !== 'request' &&
    state.stage !== 'blocked' &&
    state.stage !== 'rejected' &&
    state.stage !== 'doubt';

  return (
    <StatusCard
      variant="compact"
      icon={NOTE_ICON}
      title={titleFor(state, copy)}
      aside={
        known ? props.connection : <span className="status-card__nochip">{copy.noConnection}</span>
      }
      className={props.className}
      data-testid="sales-document-card-bench"
    >
      {known && providerSentence !== undefined && state.stage !== 'batch' && state.stage !== 'request' && state.stage !== 'blocked' ? (
        <p className="status-card__meta">{providerSentence}</p>
      ) : null}
      {showInside ? (
        <p className="status-card__meta">{input.gift ? copy.bench.gift : copy.bench.inside}</p>
      ) : null}
      <BenchBody {...props} state={state} copy={copy} />
    </StatusCard>
  );
}
