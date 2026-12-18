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
import type { useMessages } from '../../../shared/i18n';
import { interpolate } from '../../../shared/i18n/interpolate';
import {
  Callout,
  FactList,
  NoteIcon,
  PrinterIcon,
  StageRail,
  StatusCard,
  StatusCardBadge,
  type FactRow,
} from '../../../shared/ui';
import { usePlatform } from '../../../shared/plugins';
import { resolveSalesDocumentCardState } from '../lib/sales-document-card-state';
import { useDocumentCardCopy } from '../lib/use-document-card-copy';
import type {
  SalesDocumentCardInput,
  SalesDocumentCardState,
} from '../lib/sales-document-card-state.types';

type DocumentCardCopy = ReturnType<typeof useMessages<'sales-documents'>>['documentCard'];

export interface SalesDocumentCardProps {
  variant: 'bench' | 'panel';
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
  /** Panel: the document number as the host renders it (a PDF link, say). */
  numberNode?: ReactNode;
  /** Panel: the KSeF number as the host renders it (a copyable id). */
  ksefNumberNode?: ReactNode;
  /** Panel: the routing rule that chose this document, in words; `null` = none. */
  whyText?: ReactNode;
  /** Panel: pre-formatted issue / registration instant. */
  issuedAtText?: string | null;
  /** Panel: pre-formatted instant of the last send to the buyer; `null` = never. */
  mailedAtText?: string | null;
  /** Panel: the warehouse-release fact, rendered by the host (a WZ number or a badge). */
  warehouseNode?: ReactNode;
  /** Panel: the product that has no VAT rate, named in the on-hold callout. */
  blockedItemName?: string | null;
  /** Panel: the line with no catalogue product, named in the unmatched callout (#4461). */
  unmatchedItemName?: string | null;
  /** Panel: replaces the callout body when the host knows more (provider text). */
  calloutBody?: ReactNode;
  /** Panel: the action row. */
  actions?: ReactNode;
  /** Panel: the provider's own sentence for "waiting on the provider" (a plugin's wording). */
  providerWaitingNote?: string | null;
  /** Panel: the provider details disclosure. */
  details?: ReactNode;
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
        <PrinterIcon size={14} />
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
            {state.noun === 'receipt' ? b.doubtReceiptFine : b.doubtInvoiceFine}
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
              <NoteIcon size={14} />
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
                <NoteIcon size={14} />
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

function PanelCard(
  props: SalesDocumentCardProps & { state: SalesDocumentCardState; copy: DocumentCardCopy },
): ReactElement {
  const { state, copy, input } = props;
  const p = copy.panel;
  const receipt = state.noun === 'receipt';
  const provider = props.providerName ?? '';

  const rows: FactRow[] = [];
  const f = state.facts;
  if (f.issuedBy) {
    rows.push({
      key: 'issuedBy',
      label: p.facts.issuedBy,
      value: (
        <span className="fact-list__row">
          {props.connection}
          {state.rail !== null ? (
            <span className="fact-list__sub">
              {input.providerPlatformType === 'ksef'
                ? p.facts.directKsef
                : interpolate(p.facts.viaKsef, { provider })}
            </span>
          ) : null}
        </span>
      ),
    });
  }
  // No rule is on record for a document issued by hand or before rules existed: the row is left
  // out rather than answered with a dash; "Dlaczego ten dokument" below explains the current rules.
  if (f.why === 'unmatched') {
    rows.push({ key: 'why', label: p.facts.whyNone, value: p.facts.unmatched, muted: true });
  } else if (f.why === 'no-rule' || props.whyText) {
    rows.push({
      key: 'why',
      label: p.facts.why,
      value: f.why === 'rule' ? props.whyText : p.facts.noRule,
      muted: true,
    });
  }
  if (f.number !== null) {
    rows.push({
      key: 'number',
      label: p.facts.number,
      value:
        f.number === 'value' ? (props.numberNode ?? <code>{input.documentNumber}</code>) : '—',
      muted: f.number !== 'value',
    });
  }
  if (f.ksefNumber !== null) {
    rows.push({
      key: 'ksefNumber',
      label: p.facts.ksefNumber,
      value:
        f.ksefNumber === 'value'
          ? (props.ksefNumberNode ?? <code>{input.ksefNumber}</code>)
          : f.ksefNumber === 'awaiting'
            ? p.facts.ksefAwaiting
            : '—',
      muted: f.ksefNumber !== 'value',
    });
  }
  if (f.issuedAt) {
    rows.push({
      key: 'issuedAt',
      label: receipt ? p.facts.registered : p.facts.issuedInvoice,
      value: props.issuedAtText ?? '—',
    });
  }
  if (f.toBuyer !== null) {
    rows.push({
      key: 'toBuyer',
      label: p.facts.toBuyer,
      value:
        f.toBuyer === 'after-ksef'
          ? p.facts.afterKsef
          : f.toBuyer === 'held'
            ? p.facts.heldKsef
            : props.mailedAtText != null
              ? receipt
                ? interpolate(p.facts.emailedReceiptLink, { time: props.mailedAtText })
                : `${p.facts.emailed} ${props.mailedAtText}`
              : p.facts.notSent,
      muted: f.toBuyer !== 'emailed' || props.mailedAtText == null,
    });
  }
  if (f.warehouse !== null && props.warehouseNode != null) {
    rows.push({ key: 'warehouse', label: p.facts.warehouse, value: props.warehouseNode });
  }

  const railLabels: Record<string, string> = {
    issued: p.rail.issued,
    sentToKsef: p.rail.sentToKsef,
    accepted: p.rail.accepted,
  };
  const rail = state.rail;

  const calloutText = ((): { title?: string; body?: string } => {
    switch (state.stage) {
      case 'issuing':
        return {
          body: receipt
            ? p.callout.issuingReceipt
            : props.providerName
              ? interpolate(p.callout.issuingInvoice, { provider })
              : p.callout.issuingInvoiceNoName,
        };
      case 'waiting':
        return {
          body:
            props.providerWaitingNote != null
              ? props.providerWaitingNote
              : interpolate(p.callout.waitingKsef, {
                  provider: input.providerPlatformType === 'ksef' ? copy.title.invoice : provider,
                }),
        };
      case 'issued':
        return { body: receipt ? p.callout.receiptFinal : undefined };
      case 'ksefRejected':
        return { title: p.callout.ksefRejectedTitle, body: p.callout.ksefRejectedFix };
      case 'rejected':
        return {
          title: interpolate(
            receipt ? p.callout.rejectedTitleReceipt : p.callout.rejectedTitleInvoice,
            { provider },
          ),
          body: p.callout.rejectedFine,
        };
      case 'doubt':
        return {
          title: interpolate(p.callout.doubtTitle, { provider }),
          body: receipt
            ? `${p.callout.doubtReceipt} ${p.callout.doubtReceiptAutoCheck}`
            : p.callout.doubtInvoice,
        };
      case 'blocked':
        return {
          title: p.callout.blockedTitle,
          body:
            props.blockedItemName != null && props.blockedItemName !== ''
              ? interpolate(p.callout.blockedBodyNamed, { product: props.blockedItemName })
              : p.callout.blockedBody,
        };
      case 'none':
        return {
          title: p.callout.noneTitle,
          body: `${p.callout.none}${input.role === 'admin' ? '' : ` ${p.callout.noneAdmin}`}`,
        };
      case 'batch':
        return { body: p.callout.batch };
      case 'request':
        return { body: p.callout.request };
      case 'unknown':
        return { body: p.callout.unknown };
      case 'checking':
        return { body: p.callout.unmatchedChecking };
      case 'unmatched':
        return {
          title: p.callout.unmatchedTitle,
          body:
            props.unmatchedItemName != null && props.unmatchedItemName !== ''
              ? interpolate(p.callout.unmatchedNamed, { product: props.unmatchedItemName })
              : p.callout.unmatched,
        };
      case 'link':
      case 'notPrintable':
        return {};
    }
  })();
  const callout = state.callout;

  return (
    <>
      {rail === null ? null : (
        <StageRail
          ariaLabel={p.rail.label}
          steps={rail.steps.map((step) => ({ key: step, label: railLabels[step] ?? step }))}
          at={rail.at}
          stop={rail.stop === null ? undefined : { tone: rail.stop.tone, label: p.rail.rejected }}
        />
      )}
      <FactList rows={rows} />
      {callout === null ? null : (
        <Callout tone={callout.tone} title={calloutText.title} spinner={callout.spinner}>
          {/* The provider's own words are the office's: a viewer gets a pointer. */}
          {callout.detailVisible || (state.stage !== 'ksefRejected' && state.stage !== 'rejected')
            ? (props.calloutBody ?? calloutText.body)
            : p.callout.hidden}
        </Callout>
      )}
      {props.actions}
      {props.details}
    </>
  );
}

export function SalesDocumentCard(props: SalesDocumentCardProps): ReactElement {
  const copy = useDocumentCardCopy();
  const providerPlatform = usePlatform(props.input.providerPlatformType ?? undefined);
  const state = resolveSalesDocumentCardState(props.input);
  const { input } = props;

  if (props.variant === 'panel') {
    const rec = state.noun === 'receipt';
    const badge =
      state.stage === 'issuing' && rec
        ? copy.panel.badge.issuingReceipt
        : state.stage === 'issued'
          ? rec
            ? copy.panel.badge.issuedReceipt
            : state.badge.ksefAccepted
              ? copy.panel.badge.issuedKsef
              : copy.panel.badge.issued
          : copy.panel.badge[state.stage];
    const title =
      state.noun === 'receipt'
        ? copy.panel.title.receipt
        : state.noun === 'invoice'
          ? copy.panel.title.invoice
          : copy.panel.title.none;
    return (
      <StatusCard
        variant="panel"
        icon={NOTE_ICON}
        title={title}
        aside={
          <StatusCardBadge tone={state.badge.tone} pulse={state.badge.pulse}>
            {badge}
          </StatusCardBadge>
        }
        className={props.className}
        data-testid="sales-document-card-panel"
      >
        <PanelCard {...props} providerWaitingNote={providerPlatform?.documentWaitingNote ?? null} state={state} copy={copy} />
      </StatusCard>
    );
  }

  const known = state.stage !== 'none' && state.stage !== 'unknown';
  const providerSentence =
    input.providerPlatformType !== null && state.noun === 'invoice'
      ? providerPlatform?.documentRouteNote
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
