/**
 * Sales Document Panel (#2160, ADR-041 §3a/3b)
 *
 * Unifies `OrderInvoicePanel` (invoicing) and `OrderReceiptPanel` (fiscalization)
 * into ONE "Sales document" slot on the order detail page, per the epic #2154
 * mockup (tabs 01 "Before/after" and 03 "Order"): an order gets at most one
 * *originating* sales document — invoice OR fiscal receipt, never both — so the
 * two independent, uncoordinated panels the pre-#2160 page rendered are
 * replaced with one panel that reads whichever document (if any) the order
 * actually carries and renders exactly one `.doc-slot`.
 *
 * This is a MERGE of the two panels' presentation, not a rewrite of either
 * one's underlying data/mutation logic: every query hook, mutation hook, pure
 * derivation helper, and status/KV/artefact display component below is the
 * SAME one `OrderInvoicePanel` / `OrderReceiptPanel` used, now re-exported from
 * their feature barrels for this cross-feature consumer (see the barrel
 * docstrings). `OrderInvoicePanel` and `OrderReceiptPanel` themselves were
 * deleted — nothing else rendered them (verified: both were comment-only
 * references elsewhere).
 *
 * Composes across TWO features (`invoicing` + `fiscalization`), so it lives in
 * `orders` — the feature that already owns `order-detail-page.tsx` and has no
 * counterpart context of its own to prefer over the other two (matching the
 * issue's own "likely a new small feature or features/orders/components/"
 * steer, and the #1787 precedent for cross-feature consumption via a public
 * barrel).
 *
 * FOUR STATES (issue AC):
 *   1. Filled            — an `InvoiceRecord` or `FiscalRegistrationRecord`
 *      exists; rendered inside `.doc-slot--filled` with the SAME per-status
 *      body each original panel rendered (connection lock, KV block, provider
 *      extras slot, correction flow, retry/in-doubt handling — all reused
 *      verbatim). See the KNOWN GAP note below re: corrections-as-follow-up.
 *   2. Empty + reason     — no document, and either a persisted gate-block
 *      reason (`order.salesDocumentBlockReason`, #2100/#2156) or the one
 *      client-derivable ambiguity signal for a not-yet-re-evaluated order
 *      (`resolveSalesDocumentBlockCopy` — see that module for the kind-aware
 *      copy rules: the persisted reason is document-kind-agnostic, so this
 *      panel derives `kind` locally from its own candidate pool).
 *   3 / 4. Blocked-by-other-kind — no longer rendered as a state of its own
 *      (#3766). A filled slot offers no action for the OTHER document kind, so
 *      the "This order already has a document" warning explained a refusal of
 *      a control the operator could not reach, on every issued document whose
 *      connection also carried the other kind. The one-document rule is still
 *      enforced server-side (ADR-041 §3b, #2047 / #2157); the filled slots are
 *      mutually exclusive, so neither ever renders an action for the other
 *      kind, and the settled invoice's "Why this document?" disclosure states
 *      the rule. Both mutations still handle a defensive 409 (below) in case
 *      a concurrent write from elsewhere races the read.
 *
 * KNOWN GAP — corrections are not rendered as a linked follow-up row: a
 * correction is stored as its own separate `InvoiceRecord` row (verified:
 * neither the entity nor its ORM table carries a `correctionOf` / parent-id
 * column), and `useOrderInvoiceQuery` — like the pre-#2160 panel — reads only
 * the single LATEST record for the order (`findLatestByOrderId`). There is no
 * endpoint that lists every invoice record for one order, so once a correction
 * is issued this panel (like its predecessor) shows the CORRECTION as "the"
 * document; it cannot also show the original beside it as a follow-up. The
 * existing "Issue correction" entry point (button + `InvoiceCorrectionFlow`
 * dialog) is preserved unchanged. Building the full history view is a
 * follow-up requiring a new backend read, tracked as a deviation from the
 * mockup rather than silently approximated.
 *
 * @module apps/web/src/features/orders/components
 */
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Dialog, DialogContent, DialogTitle, KeyValueList, Select, StatusBadge, TimeDisplay } from '@openlinker/ui';
import type { KeyValueItem } from '@openlinker/ui';

import { useConnectionsQuery } from '../../connections';
import {
  formatReceiptLineName,
  readDeliveryOnDocuments,
  resolveDeliveryLine,
} from '../../delivery-on-documents/lib/delivery-line';
import { captureDemoEvent } from '../../demo';
import {
  interpolate,
  useFormat,
  useMessages,
  usePlural,
  type Formatters,
  type Messages,
  type ResolvedCopy,
} from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { isSafeHttpUrl } from '../../../shared/lib/is-safe-http-url';
import { formatDateTimeThisYear } from '../../../shared/format/format-date';
import { useActiveLocale } from '../../../shared/i18n/use-locale';
import { printBlob } from '../../../shared/lib/print-blob';
import { ApiError } from '../../../shared/api/api-error';
import { usePlatform, usePlatforms } from '../../../shared/plugins';
import { resolvePlatformShortLabel } from '../../mappings';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { SendDocumentEmail } from './send-document-email';
import { useOrderDocumentEmailsQuery } from '../hooks/use-order-document-emails-query';
import { SalesDocumentCardActions } from './sales-document-card-actions';
import { toOrderSalesDocumentCardInput } from '../lib/to-sales-document-card-input';
import { useWriteAccess, useIsAdmin } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { formatTaxRate } from '../../../shared/format/format-tax-rate';
import { useDemoMode } from '../../system';
import {
  resolveSalesDocumentCardState,
  resolveSalesDocumentReasonCopy,
  useDocumentCardCopy,
  heldStateOf,
  OrderRoutingTraceSection,
  useRuleCopy,
  SalesDocumentCard,
  type SalesDocumentCardActionId,
  type SalesDocumentCardInput,
} from '../../sales-documents';
import { useSession } from '../../../shared/auth/use-session';
import { toCardRole } from '../../../shared/types/card-role.types';
import { PlatformChip, ProviderDetails } from '../../../shared/ui';
import {
  describeMatchedSalesDocumentRule,
} from '../lib/describe-matched-sales-document-rule';
import { resolveAfterIssueAttentionCopy } from '../lib/after-issue-attention';

import {
  useOrderInvoiceQuery,
  useIssueInvoiceMutation,
  useWarningAcknowledgement,
  resolveIssueErrorMessage,
  isMissingNumberingSeriesError,
  readConnectionSettingErrorCode,
  isConnectionSettingFailureCode,
  deriveInvoiceDisplayStatus,
  canRetryInvoice,
  resolveFailureCopy,
  isPrimaryInvoicingConnection,
  resolveIssuableConnection,
  resolveIssuingConnection,
  selectInvoicingCandidates,
  selectReauthInvoicingConnections,
  RegulatoryStatusBadge,
  DocumentTypeSelect,
  DOCUMENT_TYPE_LABEL_FALLBACK,
  InvoicePdfLink,
  InvoiceMarketplaceUploadStatus,
  resolveSalesDocumentBlockCopy,
  resolveMissingTaxRateScope,
  splitShippingAcrossRates,
  minorUnitExponentFor,
  useResendToAuthorityMutation,
  type InvoiceRecord,
  type SalesDocumentBlockCopyKind,
  type RateLessLine,
} from '../../invoicing';

import {
  useOrderFiscalRegistrationsQuery,
  useFiscalRegistrationProgressQuery,
  useRegisterFiscalReceiptMutation,
  useReconcileFiscalRegistrationMutation,
  selectFiscalizationCandidates,
  deriveFiscalReceiptDisplayStatus,
  canRetryFiscalReceipt,
  resolveFiscalFailureCopy,
  FiscalFailureDetails,
  CopyFiscalFailureDetailsButton,
  FiscalArtefactList,
  FiscalEarlierAttempts,
  type AcceptedFiscalRegistration,
  type FiscalRegistrationRecord,
} from '../../fiscalization';

import type { IssueInvoiceOptions } from '../../invoicing';
import type { ResolvedDeliveryLine } from '../../delivery-on-documents/lib/delivery-line';
import type { OrderRecord } from '../api/orders.types';
import { parseOrderSnapshot } from '../api/order-snapshot.schema';
import { humanizeExtraKey } from '../lib/humanize-extra-key';
import { issuedRefOf, orderRoutingFacts } from '../lib/order-routing-facts';
import type { ParsedOrderItem, ParsedOrderTotals } from '../api/order-snapshot.schema';

interface SalesDocumentPanelProps {
  order: OrderRecord;
  /**
   * Where the document's technical key/value list is rendered, since it is not
   * part of the card. The page passes the element it owns for it (the order
   * page: its "Technical data" section); `null` while that element is not
   * mounted yet, in which case the list is not rendered. Required, so a new
   * mount point has to decide where the list goes.
   */
  technicalSlot: HTMLElement | null;
  /**
   * #4461: a line with no catalogue product. The card states it and offers the
   * two ways out (the page owns the dialogs), and the undo while no document exists.
   */
  unmatched?: {
    state: 'awaiting' | 'checking' | 'accepted' | null;
    itemName: string | null;
    onMatch: () => void;
    onProcess: () => void;
    onUndo: () => void;
  };
}

type PanelCopy = ResolvedCopy<Messages['orders']>['salesDocumentPanel'];

/**
 * The rows of a document's field list, split by who needs them (#4065). An
 * operator glancing at an order needs which document it is and when it was
 * issued; everything else is support data and starts collapsed.
 */
interface DocumentFieldItems {
  summary: KeyValueItem[];
  details: KeyValueItem[];
}

/** Mirrors `buildInvoiceFieldItems` from the pre-#2160 `OrderInvoicePanel`. */
function buildInvoiceFieldItems(
  invoice: InvoiceRecord,
  showRegulatoryBadge: boolean,
  copy: PanelCopy,
): DocumentFieldItems {
  const summary: KeyValueItem[] = [
    {
      id: 'number',
      label: copy.invoice.field.number,
      value: invoice.providerInvoiceNumber ? (
        <InvoicePdfLink invoiceNumber={invoice.providerInvoiceNumber} pdfUrl={invoice.pdfUrl} />
      ) : (
        <span className="text-muted">—</span>
      ),
    },
  ];

  if (showRegulatoryBadge) {
    summary.push({
      id: 'clearance',
      label: copy.invoice.field.clearance,
      value: <RegulatoryStatusBadge status={invoice.regulatoryStatus} />,
    });
  }

  summary.push({
    id: 'issued',
    label: copy.invoice.field.issued,
    value: invoice.issuedAt ? (
      <TimeDisplay iso={invoice.issuedAt} format="datetime" className="mono-text" />
    ) : (
      <span className="text-muted">—</span>
    ),
  });

  const details: KeyValueItem[] = [
    {
      id: 'document',
      label: copy.invoice.field.document,
      value: DOCUMENT_TYPE_LABEL_FALLBACK[invoice.documentType] ?? invoice.documentType,
    },
  ];

  return { summary, details };
}

/** Mirrors `buildRegisteredFieldItems` from the pre-#2160 `OrderReceiptPanel`. */
function buildFiscalFieldItems(
  record: FiscalRegistrationRecord,
  copy: PanelCopy,
): DocumentFieldItems {
  const notReported = (
    <span className="text-muted">{copy.fiscalReceipt.field.notReported}</span>
  );

  const summary: KeyValueItem[] = [
    {
      id: 'documentReference',
      label: copy.fiscalReceipt.field.documentReference,
      value: record.documentReference ?? notReported,
      mono: Boolean(record.documentReference),
    },
    {
      id: 'registeredAt',
      label: copy.fiscalReceipt.field.registeredAt,
      value: record.registeredAt ? (
        <TimeDisplay iso={record.registeredAt} format="datetime" className="mono-text" />
      ) : (
        <span className="text-muted">—</span>
      ),
    },
  ];

  const details: KeyValueItem[] = [
    {
      id: 'signingIdentity',
      label: copy.fiscalReceipt.field.signingIdentity,
      value: record.signingIdentity ?? notReported,
      mono: Boolean(record.signingIdentity),
    },
  ];

  if (record.regimeExtras) {
    for (const [key, value] of Object.entries(record.regimeExtras)) {
      // Humanized for reading only; the vendor key is provider vocabulary and
      // is not translated.
      details.push({ id: `extra-${key}`, label: humanizeExtraKey(key), value, mono: true });
    }
  }

  return { summary, details };
}

/** The collapsed technical details of a document, below the card. */
function DocumentDetails({
  items,
  copy,
}: {
  items: KeyValueItem[];
  copy: PanelCopy;
}): ReactElement | null {
  if (items.length === 0) return null;
  return (
    <details
      className="sales-document-panel__routing-disclosure sales-document-panel__technical-details"
      data-testid="sales-document-technical-details"
    >
      <summary>{interpolate(copy.panel.technicalDetails, { count: items.length })}</summary>
      <KeyValueList items={items} />
    </details>
  );
}

function printOrOpenFiscalDocument(
  artefact: { content: string; contentType: string | null },
  print: boolean,
  onFail: () => void,
): void {
  try {
    const bytes = Uint8Array.from(atob(artefact.content), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: artefact.contentType ?? 'application/pdf' });
    if (print) {
      if (!printBlob(blob)) onFail();
    } else {
      window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer');
    }
  } catch {
    onFail();
  }
}

/** Block reasons the card words itself (it names the product, or says the document is on request): no extra sentence on top. */
const CARD_WORDED_BLOCKS: ReadonlySet<string> = new Set(['missing-tax-rate', 'trigger-model-manual']);

/** Reasons whose primary action already issues the document, so the manual-override disclosure would only repeat it. */
const ISSUE_NOW_BLOCKS: ReadonlySet<string> = new Set(['trigger-model-manual', 'trigger-model-batched']);

export function SalesDocumentPanel({
  order,
  technicalSlot,
  unmatched,
}: SalesDocumentPanelProps): ReactElement | null {
  const ordersCopy = useMessages('orders');
  const copy = ordersCopy.salesDocumentPanel;
  const cardActionCopy = useDocumentCardCopy().actions;
  const documentCardFacts = useDocumentCardCopy().panel.facts;
  const locale = useActiveLocale();
  const format = useFormat();
  const plural = usePlural();
  const { showToast } = useToast();
  const connectionsQuery = useConnectionsQuery();
  const demoMode = useDemoMode();
  const navigate = useNavigate();
  const documentCardCopy = useMessages('sales-documents').documentCard.panel.callout;
  // The empty state's manual-override disclosure, opened by the card's "Issue by hand".
  const [manualOpen, setManualOpen] = useState(false);
  // #2561 — both write paths are admin-only server-side (`@Roles('admin')`);
  // the manual "pick either kind" override is gated on the same fact so a
  // non-admin session never sees a control that would 403. `useIsAdmin()` is
  // the one place `role` is compared against `'admin'` in `apps/web`.
  const isAdmin = useIsAdmin();
  // Reads the same history the Activity timeline and the composer read, so the card's "To the buyer" fact says sent or not sent.
  // The send history is readable by every office role (the API lists it for admin, operator and viewer);
  // sending stays admin-only, so reading it here is what lets an operator see "sent" without a way to resend.
  const emailHistoryRole = useSession().session.user?.role;
  const emailsQuery = useOrderDocumentEmailsQuery(
    emailHistoryRole === undefined || emailHistoryRole === 'packer' ? '' : order.internalOrderId,
  );
  // #2562 — one live region carries every wait/outcome announcement below.
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  // A live region that does not CHANGE is not re-announced, so an identical
  // consecutive outcome (retry a register, get the same answer) would be
  // silent for a screen-reader user. A zero-width suffix toggles the text
  // node without changing a single word that is read out.
  const announce = useCallback((message: string): void => {
    setLiveAnnouncement((prev) => {
      const bare = prev.replace(/\u200B$/, '');
      if (bare !== message) return message;
      return prev.endsWith('\u200B') ? message : `${message}\u200B`;
    });
  }, []);

  // ── Invoicing data + actions ──────────────────────────────────────────
  const [documentType, setDocumentType] = useState<string>('invoice');
  const [pickedConnectionId, setPickedConnectionId] = useState<string | null>(null);
  const [switchTargetId, setSwitchTargetId] = useState<string | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  // The "send by email" composer lives in a dialog the card's action opens (#4380).
  const [emailOpen, setEmailOpen] = useState(false);
  const [missingNumbering, setMissingNumbering] = useState(false);
  // DEF-20: what the operator states about this sale when issuing by hand.
  const [issueOptions, setIssueOptions] = useState<IssueInvoiceOptions>({});

  const invoiceWrite = useWriteAccess('invoices:write', demoMode);
  const invoiceQuery = useOrderInvoiceQuery(order.internalOrderId);
  const issueMutation = useIssueInvoiceMutation();
  const issueAcknowledgement = useWarningAcknowledgement(issueMutation.isPending);
  const resendMutation = useResendToAuthorityMutation();

  // ── Fiscalization data + actions ──────────────────────────────────────
  const [pickedFiscalConnectionId, setPickedFiscalConnectionId] = useState<string | null>(null);
  // #2559 — set when a register/reconcile attempt is refused because another
  // attempt already holds the exactly-once claim (a 409). It is cleared the
  // moment progress next settles, so it never survives past the attempt it
  // describes.
  // Held as the INSTANT of contention rather than a bare boolean: the clear
  // below has to wait for an answer that post-dates the 409, and a boolean
  // carries no way to tell one apart from the poll that was already on screen.
  const [contendedAt, setContendedAt] = useState<number | null>(null);
  const contended = contendedAt !== null;
  const fiscalQuery = useOrderFiscalRegistrationsQuery(order.internalOrderId);
  const registerMutation = useRegisterFiscalReceiptMutation();
  const reconcileMutation = useReconcileFiscalRegistrationMutation();

  const allConnections = connectionsQuery.data ?? [];
  // #3186 — the rule that decided this order's document kind, when a rule
  // engine match produced the route. `null` covers BOTH "no rule decided" (a
  // country default, the pre-#2170 single-primary fallback, a manually issued
  // document) AND "one did, but has since been deleted" — the disclosure is
  // simply absent either way, never rendered with a stale/guessed explanation.
  const matchedRule = order.salesDocument?.matchedRule ?? null;
  const afterIssueAttention = resolveAfterIssueAttentionCopy(
    order.salesDocument?.afterIssueAttention,
    ordersCopy.afterIssueAttention,
  );
  const matchedRuleConnection =
    matchedRule !== null ? (allConnections.find((c) => c.id === matchedRule.connectionId) ?? null) : null;
  const matchedRuleConnectionName =
    matchedRule !== null
      ? (allConnections.find((c) => c.id === matchedRule.connectionId)?.name ?? matchedRule.connectionId)
      : '';
  // The card's "why" row names the rule in the rules page's own words (channel, conditions, kind, issuer).
  const connectionName = useCallback(
    (id: string): string => allConnections.find((c) => c.id === id)?.name ?? id,
    [allConnections],
  );
  const ruleCopy = useRuleCopy(connectionName, connectionName);
  const whyText =
    matchedRule !== null
      ? (
          <span
            data-testid="sales-document-matched-rule"
            // The full sentence stays one hover away: the row names the rule, the title explains it.
            title={describeMatchedSalesDocumentRule(
              matchedRule,
              matchedRuleConnectionName,
              ordersCopy.matchedSalesDocumentRule,
            )}
          >
            {interpolate(ordersCopy.matchedSalesDocumentRule.name.rule, {
              name: ruleCopy.ruleText({
                conditions: matchedRule.conditions.map(({ values, ...c }) => ({
                  ...c,
                  ...(values ? { values: [...values] } : {}),
                })),
                documentKind: matchedRule.documentKind === 'invoice' ? 'invoice' : 'fiscal-receipt',
                connectionId: matchedRule.connectionId,
              }),
            })}
          </span>
        )
      : null;
  const cardRole = toCardRole(useSession().session.user?.role);
  const invoicingConnections = selectInvoicingCandidates(allConnections);
  const reauthConnections = selectReauthInvoicingConnections(allConnections);
  const fiscalCandidates = selectFiscalizationCandidates(allConnections);

  const fiscalCopy = useMessages('fiscalization');
  const invoice = invoiceQuery.data ?? null;
  const fiscalRecords = fiscalQuery.data ?? [];
  // Newest record only — mirrors the pre-#2160 `OrderReceiptPanel` (a record on
  // a second connection is unusual but not this surface's concern to reconcile).
  const fiscalRecord = fiscalRecords[0] ?? null;
  const fiscalConnection = allConnections.find((c) => c.id === fiscalRecord?.connectionId) ?? null;
  const fiscalPlatform = usePlatform(fiscalConnection?.platformType);
  const ReceiptDetailsSection = fiscalPlatform?.receiptDetailsSection ?? null;
  const shipmentUiMessages = useMessages('shipments');

  // ── Where the registration has got to (#2526) ──
  // Scoped to the connection the record is on, or - before any record exists -
  // the one an action here would register on, because that is the pair the
  // exactly-once key is built from.
  const fiscalProgressConnectionId =
    fiscalRecord?.connectionId ?? pickedFiscalConnectionId ?? fiscalCandidates[0]?.id ?? '';
  const fiscalProgressQuery = useFiscalRegistrationProgressQuery(
    order.internalOrderId,
    fiscalProgressConnectionId,
  );
  const fiscalProgress = fiscalProgressQuery.data?.progress;
  // The two states with work outstanding. `queued` is the one no record can
  // describe: the request has been accepted and the job has not run yet, so
  // there is nothing but the job to read.
  const fiscalWorkOutstanding = fiscalProgress === 'queued' || fiscalProgress === 'running';

  // #3960 - asking again after a refusal creates a NEW attempt record, so the
  // refused ones stay on record. While the next attempt waits or runs, the
  // newest record IS the refused attempt, so it joins the earlier list rather
  // than rendering as the receipt's current state.
  const fiscalNextAttemptQueued =
    fiscalWorkOutstanding && fiscalRecord?.status === 'failed' && fiscalRecord.failureMode === 'rejected';
  const fiscalEarlierAttempts = fiscalRecord
    ? fiscalRecords.filter(
        (candidate) =>
          candidate.connectionId === fiscalRecord.connectionId &&
          candidate.status === 'failed' &&
          candidate.failureMode === 'rejected' &&
          (candidate.id !== fiscalRecord.id || fiscalNextAttemptQueued),
      )
    : [];
  // 1-based, as an operator counts.
  const fiscalCurrentAttemptNumber = fiscalRecord
    ? fiscalRecord.attempt + (fiscalNextAttemptQueued ? 2 : 1)
    : 1;

  // #2559 — a contended attempt is transient by nature: once progress moves
  // past the window that produced it, the flag is stale and must clear itself
  // rather than sticking to a record it no longer describes.
  //
  // The clear waits for a progress read taken AFTER the 409. Clearing on the
  // reading already on screen would retire the flag in the same commit that
  // set it - the peer attempt has not reached `sync_jobs` yet, so the last
  // poll still says `not-requested` - and the operator would be told nothing.
  const progressUpdatedAt = fiscalProgressQuery.dataUpdatedAt;
  useEffect(() => {
    if (contendedAt === null || fiscalWorkOutstanding) return;
    if (progressUpdatedAt > contendedAt) {
      setContendedAt(null);
    }
  }, [contendedAt, fiscalWorkOutstanding, progressUpdatedAt]);

  // ── Invoicing connection resolution (verbatim from the pre-#2160 panel) ──
  // Resolved BEFORE the early returns below: `usePlatform` is a hook, and a hook
  // that only runs once the connections have loaded changes the hook order
  // between the loading render and the loaded one.
  const lock = invoice ? resolveIssuingConnection(invoice, allConnections) : null;
  const issuableConnection = invoice
    ? null
    : resolveIssuableConnection(invoicingConnections, pickedConnectionId);
  const invoicingConnection = lock ? lock.connection : issuableConnection;
  const platform = usePlatform(invoicingConnection?.platformType);
  // The card names the provider by its short label ("Subiekt nexo"), the way the plugin's own chip does.
  const platformList = usePlatforms();
  const shortPlatformName = (platformType: string): string => resolvePlatformShortLabel(platformList, platformType);
  const InvoiceDetailSection = platform?.invoiceDetailSection ?? null;
  const InvoiceCorrectionFlow = platform?.invoiceCorrectionFlow ?? null;
  const InvoiceIssueOptions = platform?.invoiceIssueOptions ?? null;

  // Loading skeleton while connections settle, sized to match the loaded
  // panel's header + one body row so the section never changes height when
  // the real content arrives (#2562).
  if (connectionsQuery.isLoading) {
    return (
      <section
        className="detail-section sales-document-panel sales-document-panel--loading"
        aria-busy="true"
      >
        <div className="sales-document-panel__skeleton sales-document-panel__skeleton--headline" aria-hidden="true" />
        <div className="sales-document-panel__skeleton" aria-hidden="true" />
      </section>
    );
  }

  // Whole-panel capability gate: hide only when NOTHING exists and NOTHING
  // could be created right now. Unlike the pre-#2160 `OrderReceiptPanel`
  // (which hid unconditionally once its capability candidates list emptied,
  // even over an existing `registered` record), an existing document of
  // EITHER kind is always an accounting/registration fact and is never hidden
  // by a later capability change — matching the invoicing side's existing
  // #2047 design principle, now applied uniformly.
  if (
    invoice === null &&
    fiscalRecord === null &&
    invoicingConnections.length === 0 &&
    reauthConnections.length === 0 &&
    fiscalCandidates.length === 0
  ) {
    return null;
  }

  const showInvoiceSlot = invoice !== null;
  // Outstanding work opens the slot even with no record. Without that, an order
  // reopened in the window right after the operator asked would fall through to
  // the empty state and offer to register the sale again.
  // `stalled` with no record is a real state - a job that gave up before
  // `register` ever wrote a row - and it is the one state whose whole purpose is
  // to say a previous request stopped. Without it here the panel falls through
  // to the empty state and says nothing at all.
  // A contended attempt (#2559) opens the slot for the same reason: a peer holds
  // the exactly-once claim RIGHT NOW, and the empty state would answer that by
  // offering to register the sale a second time.
  const showFiscalSlot =
    !showInvoiceSlot &&
    (fiscalRecord !== null ||
      fiscalWorkOutstanding ||
      contended ||
      fiscalProgress === 'stalled');
  const showEmptyState = !showInvoiceSlot && !showFiscalSlot;
  // #4437: a held order is told by the routing section's one red card (state, sentence, fix); the
  // empty card's "no document / issue by hand" would contradict it.
  const routingTrace = order.salesDocument?.trace ?? null;
  const routingHeld =
    showEmptyState &&
    routingTrace !== null &&
    issuedRefOf(order.salesDocument) === null &&
    heldStateOf(routingTrace.decision) !== null;

  const showConnectionPicker = !invoice && invoicingConnections.length > 1;
  const requiresConnectionPick = showConnectionPicker && issuableConnection === null;
  const setPrimaryTarget = invoicingConnections[0] ?? null;

  const duplicateConnectionNames = (invoice?.otherInvoicingConnectionIds ?? []).map(
    (id) => allConnections.find((c) => c.id === id)?.name ?? id,
  );

  const showRegulatoryBadge = Boolean(invoice && invoice.regulatoryStatus !== 'not-applicable');
  const switchCandidates =
    invoice && canRetryInvoice(invoice)
      ? invoicingConnections.filter((c) => c.id !== invoice.connectionId)
      : [];
  const switchTarget =
    switchCandidates.find((c) => c.id === switchTargetId) ?? switchCandidates[0] ?? null;

  const invoiceDisplayStatus = deriveInvoiceDisplayStatus(invoice);
  const invoiceSettled = !invoiceQuery.isError && !invoiceQuery.isLoading;
  // Computed once so the failure alert can tell whether the stored reason is
  // already its headline (the connection-setting codes) and not repeat it.
  const invoiceFailureHeadline = invoice ? resolveFailureCopy(invoice) : null;

  const issueOn = (connection: { id: string }): void => {
    issueAcknowledgement.reset();
    submitIssue(connection, []);
  };

  const submitIssue = (connection: { id: string }, acknowledgeWarnings: string[]): void => {
    setMissingNumbering(false);
    announce(copy.invoice.announce.issuing);
    issueMutation.mutate(
      {
        connectionId: connection.id,
        orderId: order.internalOrderId,
        documentType,
        ...issueOptions,
        ...(acknowledgeWarnings.length > 0 ? { acknowledgeWarnings } : {}),
      },
      {
        onSuccess: () => {
          setSwitchTargetId(null);
          announce(copy.invoice.announce.issued);
          showToast({
            tone: 'success',
            title: copy.invoice.action.issued,
            description: copy.invoice.action.issuedBody,
          });
        },
        onError: (error) => {
          // DEF-26 and friends: a refusal the operator may overrule opens a
          // confirm dialog instead of a toast.
          if (issueAcknowledgement.offer(error, (codes) => submitIssue(connection, codes))) {
            announce(copy.invoice.announce.needsConfirmation);
            return;
          }
          if (isMissingNumberingSeriesError(error)) {
            announce(
              copy.invoice.announce.numberingMissing,
            );
            setMissingNumbering(true);
            return;
          }
          // A failed attempt is a stored record (#3772): re-read it on EVERY
          // error, so the panel shows what happened in place. Without this
          // the panel kept offering "Issue invoice" until a page reload.
          void invoiceQuery.refetch();
          const connectionSettingCode = readConnectionSettingErrorCode(error);
          if (connectionSettingCode !== null) {
            // Answered in place, like missing numbering: the refetched record
            // renders an alert that names the setting and links to the
            // connection. A toast on top would say it twice. The announcement
            // follows the code the same way the Alert title does - a setting
            // the provider refused is not a missing one.
            announce(
              connectionSettingCode === 'connection-setting-rejected'
                ? copy.invoice.announce.connectionSettingRejected
                : copy.invoice.announce.connectionSetupIncomplete,
            );
            return;
          }
          announce(copy.invoice.announce.issueFailed);
          showToast({
            tone: 'error',
            title: copy.invoice.action.issueFailed,
            description: resolveIssueErrorMessage(error),
          });
          // A 409 means the server refused: the order is already
          // issuing/issued here, or already invoiced/registered ELSEWHERE
          // (#2047 / #2157). Re-read the receipt too, so the panel shows the
          // real record instead of the stale empty state - the proactive gate
          // above should already prevent this attempt, but a concurrent write
          // from elsewhere can still race it.
          if (error instanceof ApiError && error.status === 409) {
            void fiscalQuery.refetch();
          }
        },
      },
    );
  };

  const handleIssue = (): void => {
    if (!invoicingConnection) return;
    issueOn(invoicingConnection);
  };

  // ── Fiscalization connection resolution + actions ──
  const defaultFiscalConnectionId = pickedFiscalConnectionId ?? fiscalCandidates[0]?.id ?? '';

  const fiscalSettled = !fiscalQuery.isError && !fiscalQuery.isLoading;
  const fiscalDisplayStatus = deriveFiscalReceiptDisplayStatus(fiscalRecord);


  const handleRegister = (connectionId: string): void => {
    if (!connectionId) return;
    announce(copy.fiscalReceipt.announce.registering);
    registerMutation.mutate(
      { connectionId, orderId: order.internalOrderId },
      {
        onSuccess: (accepted) => {
          // #3960 - the answer says what the REQUEST did. It never says the sale
          // is registered: that arrives later, on the receipt itself.
          announce(announceFiscalRequest(accepted, fiscalCopy.announce));
        },
        onError: (error) => {
          // #2559 — a 409 here is the exactly-once claim refusing a SECOND
          // attempt, not a failed request: nothing was rejected and nothing
          // needs fixing, so this is the one error that gets its own tone
          // rather than the generic failure toast.
          if (error instanceof ApiError && error.status === 409) {
            setContendedAt(Date.now());
            announce(
              copy.fiscalReceipt.announce.contended,
            );
            void invoiceQuery.refetch();
            void fiscalQuery.refetch();
            return;
          }
          announce(
            copy.fiscalReceipt.announce.registerFailed,
          );
          showToast({
            tone: 'error',
            title: copy.fiscalReceipt.action.registerFailed,
            description: copy.fiscalReceipt.action.registerFailedBody,
          });
        },
      },
    );
  };

  const handleReconcile = (): void => {
    if (!fiscalRecord) return;
    reconcileMutation.mutate(
      { id: fiscalRecord.id, orderId: order.internalOrderId },
      {
        onSuccess: (result) => {
          if (result.outcome === 'resolved') {
            showToast({
              tone: 'success',
              title: copy.fiscalReceipt.reconcile.resolved,
              description: copy.fiscalReceipt.reconcile.resolvedBody,
            });
          } else if (result.outcome === 'not-found') {
            showToast({
              tone: 'info',
              title: copy.fiscalReceipt.reconcile.notFound,
              description: copy.fiscalReceipt.reconcile.notFoundBody,
            });
          } else if (result.outcome === 'still-unknown') {
            // INTERIM (#2522/#2583). Before this branch existed `still-unknown`
            // fell into the `else` below and told the operator the provider
            // cannot be queried, which is false: the check worked and simply did
            // not settle.
            //
            // The copy names the OUTCOME and never its cause. The usual cause is
            // a provider holding the sale, but the same outcome also covers an
            // answer OpenLinker could not read, where nothing about the provider
            // is known - so saying "the provider has the sale" would assert what
            // no adapter reported, which is the defect this branch exists to
            // stop. The backend distinguishes the two on the record's `detail`;
            // whether to surface that is M9's call, not this branch's.
            showToast({
              tone: 'info',
              title: copy.fiscalReceipt.reconcile.stillUnknown,
              description: copy.fiscalReceipt.reconcile.stillUnknownBody,
            });
          } else {
            showToast({
              tone: 'info',
              title: copy.fiscalReceipt.reconcile.unsupported,
              description: copy.fiscalReceipt.reconcile.unsupportedBody,
            });
          }
        },
      },
    );
  };

  // ── Empty-state routing/gate-block reason (state 2) ──
  //
  // The persisted block reason is document-kind-AGNOSTIC (#2156 resolves across
  // BOTH kinds through one shared resolver, so the columns say why nothing was
  // issued, never which kind almost was) — `kind` here is therefore derived
  // LOCALLY from this order's own candidate pool, not from the backend. Pure
  // invoice / pure fiscal-receipt render kind-specific copy; a pool that
  // genuinely spans both renders neutral "sales document" copy rather than
  // claiming a kind the data does not support.
  const blockCopyKind: SalesDocumentBlockCopyKind =
    fiscalCandidates.length === 0
      ? 'invoice'
      : invoicingConnections.length === 0
        ? 'fiscal-receipt'
        : 'mixed';
  // `requiresConnectionPick` is the one client-derivable ambiguity signal, and it
  // only exists for invoice kind (fiscalization v1 has no auto-issue/primary
  // concept — ADR-042 decision 9), so it is passed only when the pool is pure
  // invoice; a fiscal-receipt or mixed pool relies solely on the persisted reason.
  const derivedAmbiguity = blockCopyKind === 'invoice' && requiresConnectionPick;
  // #2254 - the rate-less lines, read from the order's own snapshot. The remedy
  // depends on WHY a rate is absent, and only the lines say which case this is.
  // One parse, one source of truth (#2260 review): `totals` is read from the
  // same validated result as `items`, never re-read off the raw snapshot with a
  // cast - a cast is strictly more permissive than `orderTotalsSchema`, so the
  // preview could render off totals this app's own validator rejects.
  const parsedSnapshot = parseOrderSnapshot(order.orderSnapshot);
  const snapshotItems = parsedSnapshot.items;
  const rateLessLines = collectRateLessLines(snapshotItems);
  const conflictLines = snapshotItems.filter((item) => Boolean(item.taxRateChannel));
  const blockCopy = showEmptyState
    ? resolveSalesDocumentBlockCopy(order, derivedAmbiguity, blockCopyKind, rateLessLines)
    : null;
  // #2560 — whether a hard block leaves the manual action standing.
  // `keepsAction` is the backend-vocabulary answer (`trigger-model-manual` /
  // `trigger-model-batched` keep it; every other gate reason does not), read
  // through the same copy map the `/orders` row uses so this panel cannot
  // disagree with it about which reasons are still actionable by hand.
  // `missing-tax-rate` is carved out: it already closes the action through its
  // own disabled-with-reason control (`issueRefusal`, below), which names the
  // specific rate-less lines — a second, reason-less hide here would only
  // repeat that decision with less information beside it.
  const gateReasonCopy = showEmptyState
    ? resolveSalesDocumentReasonCopy(order.salesDocumentBlockReason ?? null, order.salesDocumentUnresolvedReason)
    : null;
  const hardBlockedNoAction =
    gateReasonCopy !== null &&
    !gateReasonCopy.keepsAction &&
    order.salesDocumentBlockReason !== 'missing-tax-rate';
  // #2561 — the manual issue/register action is only ever offered where
  // nothing has been issued yet (this whole block is the empty state), and it
  // needs an admin session because both write paths behind it are
  // admin-only server-side (`@Roles('admin')`).
  const canOverride = (isAdmin || demoMode) && !hardBlockedNoAction;
  // The demo relaxation above is visibility only - the register write is
  // admin-only server-side, so a demo non-admin sees the control locked.
  const fiscalDemoReadOnly = !isAdmin && demoMode;
  // #2254 (epic F2) - the FIRST reason where the manual path must close too.
  // Every other block reason means "auto-issue did not happen" and issuing by
  // hand is a legitimate action; this one means "this cannot be issued", and the
  // backend refuses it with a 422. A live button above a red "will not be
  // issued" alert would be an invitation to a failure OL already knows about.
  // It closes the RECEIPT path for the same reason (#2255 / #2252): a device
  // stamping a tax letter nobody confirmed onto a receipt that reaches the buyer
  // and the daily report cannot be recalled.
  const missingRateReason = order.salesDocumentBlockReason === 'missing-tax-rate';
  // #2254 - what the document's shipping line(s) will say. A mixed-rate basket
  // splits shipping proportionally, so the operator can see the shape of the
  // document before it exists; one unknown line rate makes the proportion
  // uncomputable, so the whole preview collapses to a single waiting row rather
  // than showing a split OL cannot stand behind.
  // #3909 - the delivery line's wording comes from the ORDER-SOURCE connection's
  // config (ADR-082). An unreadable config (non-admin sessions do not receive
  // it) resolves to the default "Shipping" line, which is what core does too.
  const sourceConfig = allConnections.find((c) => c.id === order.sourceConnectionId)?.config;
  const deliveryLine = resolveDeliveryLine(readDeliveryOnDocuments(sourceConfig), {
    countryIso2: parsedSnapshot.shippingAddress?.country ?? null,
    methodId: parsedSnapshot.shipping?.methodId ?? null,
  });
  const shippingSplitPreview = renderShippingSplitPreview(
    snapshotItems,
    parsedSnapshot.totals,
    deliveryLine,
    order.salesDocument?.documentKind === 'fiscal-receipt',
    copy,
    format,
  );
  // #2260 review - which subject the block is about. Read once, so the copy, the
  // refusal beside the button and the receipt-side alert cannot disagree.
  const missingRateScope = missingRateReason ? resolveMissingTaxRateScope(rateLessLines) : null;
  // #2809 review — the two manual-override affordances, named ONCE. The
  // `<details>` wrapper below and the two inner blocks all test the same two
  // facts, and three literal copies of a compound condition drift: edit one and
  // you get either an empty disclosure or a control hidden inside a collapsed
  // one that never opens.
  const canIssueInvoiceManually =
    invoiceSettled && invoicingConnections.length > 0 && invoiceWrite.visible && canOverride;
  const canRegisterReceiptManually = fiscalSettled && fiscalCandidates.length > 0 && canOverride;
  const issueRefusal =
    missingRateScope === 'shipping'
      ? copy.invoice.panel.issueRefusedShipping
      : missingRateScope === 'lines'
        ? plural(rateLessLines.length, copy.invoice.panel.issueRefusedLines)
        : null;

  // ── The one document card, and what each of its actions runs ──
  // WHICH actions the card offers is the resolver's decision; this block only
  // supplies the flows that live in this panel and leaves out any it cannot run
  // right now (a read-only session, a refused gate), so nothing is drawn that
  // would fail.
  const invoiceCanWrite = invoiceWrite.visible && !invoiceWrite.demoReadOnly;
  const openEmailDialog = (): void => setEmailOpen(true);

  const handleResendKsef = (): void => {
    if (!invoice || resendMutation.isPending) return;
    announce(copy.invoice.clearance.resending);
    resendMutation.mutate(invoice.id, {
      onSuccess: () => {
        announce(copy.invoice.clearance.resent);
        showToast({
          tone: 'success',
          title: copy.invoice.clearance.resentTitle,
          description: copy.invoice.clearance.resent,
        });
        void invoiceQuery.refetch();
      },
      onError: (error) => {
        // A 501 is structural, not transient: the connection's provider never
        // implements `RegulatoryResubmitter` (only inFakt does), so this document
        // can never be re-sent. Say so on a visible surface, not only in the live
        // region, or a sighted operator keeps retrying a refusal nobody told them.
        if (error instanceof ApiError && error.status === 501) {
          const message = copy.invoice.clearance.resendUnsupported;
          announce(message);
          showToast({
            tone: 'error',
            title: copy.invoice.clearance.resendUnsupportedTitle,
            description: message,
          });
          return;
        }
        const message = copy.invoice.clearance.resendFailed;
        announce(message);
        showToast({
          tone: 'error',
          title: copy.invoice.clearance.resendFailedTitle,
          description: message,
        });
      },
    });
  };

  const invoiceHandlers: Partial<Record<SalesDocumentCardActionId, () => void>> = {};
  if (invoice !== null) {
    // Link-only: the authority's public page is the document a person opens and prints from.
    const verificationUrl = invoice.verificationUrl;
    if (verificationUrl && isSafeHttpUrl(verificationUrl)) {
      invoiceHandlers.openOnline = (): void => {
        window.open(verificationUrl, '_blank', 'noopener,noreferrer');
      };
    }
    if (invoiceCanWrite) {
      if (canRetryInvoice(invoice) && invoicingConnection) {
        invoiceHandlers.retry = (): void => {
          if (!issueMutation.isPending) handleIssue();
        };
      }
      if (switchCandidates.length > 0) {
        invoiceHandlers.issueElsewhere = (): void => setSwitchTargetId(switchCandidates[0].id);
      }
      if (invoice.regulatoryStatus === 'rejected') invoiceHandlers.resendKsef = handleResendKsef;
      if (InvoiceCorrectionFlow && invoicingConnection && !(lock?.isStale ?? false)) {
        invoiceHandlers.issueCorrection = (): void => setCorrectionOpen(true);
      }
      // An invoice in doubt has no provider lookup on main: the action tells the
      // operator how to check, exactly as the notice it replaces did.
      invoiceHandlers.checkProvider = (): void =>
        showToast({
          tone: 'info',
          title: copy.invoice.inDoubt.checkTitle,
          description: copy.invoice.inDoubt.checkBody,
        });
    }
    invoiceHandlers.email = openEmailDialog;
    invoiceHandlers.emailAgain = openEmailDialog;
    if (isAdmin) {
      invoiceHandlers.openConnection = (): void => void navigate(`/connections/${invoice.connectionId}/edit`);
    }
  }

  const fiscalCanWrite = (isAdmin || demoMode) && !fiscalDemoReadOnly;
  const fiscalHandlers: Partial<Record<SalesDocumentCardActionId, () => void>> = {};
  if (fiscalRecord !== null) {
    if (fiscalCanWrite && canRetryFiscalReceipt(fiscalRecord)) {
      fiscalHandlers.retry = (): void => {
        if (!registerMutation.isPending) handleRegister(fiscalRecord.connectionId);
      };
    }
    if (fiscalCanWrite) {
      fiscalHandlers.checkProvider = (): void => {
        if (!reconcileMutation.isPending) handleReconcile();
      };
    }
    if (isAdmin && fiscalRecord.status === 'registered') {
      fiscalHandlers.email = openEmailDialog;
      fiscalHandlers.emailAgain = openEmailDialog;
    }
    // The receipt's own artefacts are the preview and the print: a link opens the e-receipt page, a document is printed.
    const receiptLink = fiscalRecord.artefacts?.find((a) => a.medium === 'link');
    const receiptDocument = fiscalRecord.artefacts?.find((a) => a.medium === 'document');
    if (fiscalRecord.status === 'registered' && (receiptLink !== undefined || receiptDocument !== undefined)) {
      const openArtefact = (): void => {
        if (receiptLink !== undefined) {
          window.open(receiptLink.content, '_blank', 'noopener,noreferrer');
        } else if (receiptDocument !== undefined) {
          printOrOpenFiscalDocument(receiptDocument, false, () => showToast({ tone: 'warning', description: cardActionCopy.failed }));
        }
      };
      fiscalHandlers.view = openArtefact;
      fiscalHandlers.print =
        receiptDocument !== undefined
          ? (): void => printOrOpenFiscalDocument(receiptDocument, true, () => showToast({ tone: 'warning', description: cardActionCopy.failed }))
          : openArtefact;
    }
    if (isAdmin) {
      fiscalHandlers.openConnection = (): void => void navigate(`/connections/${fiscalRecord.connectionId}/edit`);
    }
  }

  const emptyHandlers: Partial<Record<SalesDocumentCardActionId, () => void>> = {};
  if (showEmptyState) {
    if (canIssueInvoiceManually && issueRefusal === null && invoicingConnection) {
      emptyHandlers.issueNow = (): void => {
        if (!issueMutation.isPending && !invoiceWrite.demoReadOnly) handleIssue();
      };
      emptyHandlers.issueAgain = emptyHandlers.issueNow;
    } else if (canRegisterReceiptManually && !missingRateReason && defaultFiscalConnectionId) {
      emptyHandlers.issueNow = (): void => {
        if (!registerMutation.isPending && !fiscalDemoReadOnly) {
          handleRegister(defaultFiscalConnectionId);
        }
      };
    }
    if (canIssueInvoiceManually || canRegisterReceiptManually) {
      emptyHandlers.issueByHand = (): void => setManualOpen(true);
    }
    if (missingRateScope === 'lines') {
      emptyHandlers.openProduct = (): void => void navigate('/products?taxRateState=missing');
    }
    if (isAdmin) {
      emptyHandlers.setUpChoice = (): void => void navigate('/settings/sales-documents');
    }
    if (unmatched) {
      emptyHandlers.matchProduct = unmatched.onMatch;
      emptyHandlers.processWithoutProduct = unmatched.onProcess;
      emptyHandlers.undoWithoutProduct = unmatched.onUndo;
    }
  }

  // A receipt being registered with no record yet (queued, running, or held by a
  // peer) still has a state to show: the card says it is going to the till.
  const receiptInFlight =
    showFiscalSlot &&
    (contended ||
      fiscalWorkOutstanding ||
      (fiscalProgress === undefined &&
        fiscalSettled &&
        (fiscalDisplayStatus === 'pending' || fiscalDisplayStatus === 'registering')));

  const renderDocumentCard = (args: {
    input: SalesDocumentCardInput;
    connection: { platformType: string; name: string } | null;
    providerName: string | null;
    handlers: Partial<Record<SalesDocumentCardActionId, () => void>>;
    invoiceId: string | null;
    /** The invoice or fiscal registration id the email history is keyed on. */
    documentId?: string | null;
    platformType: string | null;
    showActions: boolean;
    numberNode?: ReactNode;
    blockedItemName?: string | null;
    unmatchedItemName?: string | null;
    warehouseNode?: ReactNode;
    issuedAtText?: string | null;
    calloutBody?: ReactNode;
    details?: ReactNode;
  }): ReactElement => {
    // `null` = unknown (not an admin, still loading, or the read failed): never "not sent".
    const emails = emailsQuery.data;
    const sentEmails =
      emails !== undefined && args.documentId
        ? emails.filter((e) => e.documentId === args.documentId && e.outcome === 'sent')
        : null;
    const lastSent = sentEmails && sentEmails.length > 0 ? sentEmails[0] : null;
    const input: SalesDocumentCardInput =
      sentEmails === null ? args.input : { ...args.input, mailed: sentEmails.length > 0 };
    return (
    <SalesDocumentCard
      variant="panel"
      input={input}
      connection={
        args.connection ? (
          <PlatformChip platform={args.connection.platformType} name={args.connection.name} />
        ) : null
      }
      providerName={args.providerName}
      whyText={whyText}
      numberNode={args.numberNode}
      warehouseNode={args.warehouseNode}
      blockedItemName={args.blockedItemName}
      unmatchedItemName={args.unmatchedItemName}
      issuedAtText={args.issuedAtText ?? null}
      // The receipt says only the time ("link do e-paragonu w e-mailu, 14:42"); an invoice names the day too.
      mailedAtText={
        lastSent
          ? args.input.kind === 'fiscal-receipt'
            ? format.time(lastSent.createdAt)
            : formatDateTimeThisYear(lastSent.createdAt, locale)
          : null
      }
      calloutBody={args.calloutBody}
      actions={
        args.showActions ? (
          <SalesDocumentCardActions
            state={resolveSalesDocumentCardState(input)}
            invoiceId={args.invoiceId}
            platformType={args.platformType}
            handlers={args.handlers}
          />
        ) : null
      }
      details={args.details}
    />
    );
  };

  // The technical key/value list is not part of the card: it goes where the page says.
  const technicalDetails = (items: KeyValueItem[]): ReactNode =>
    technicalSlot ? createPortal(<DocumentDetails items={items} copy={copy} />, technicalSlot) : null;

  // The provider's own words, for the failed / in-doubt callouts.
  const invoiceCalloutBody: ReactNode = ((): ReactNode => {
    if (invoice === null) return undefined;
    // The authority's own reason, when the record carries one, leads the fix line; the office reads it, a read-only role gets the card's pointer.
    if (
      invoice.regulatoryStatus === 'rejected' &&
      invoice.clearanceDetail &&
      (cardRole === 'admin' || cardRole === 'operator')
    ) {
      return (
        <span data-testid="invoice-clearance-detail">
          {invoice.clearanceDetail} {documentCardCopy.ksefRejectedFix}
        </span>
      );
    }
    if (invoiceDisplayStatus === 'failed') {
      if (isConnectionSettingFailureCode(invoice.failureCode)) {
        return (
          <span data-testid="invoice-setup-incomplete">
            <strong>
              {interpolate(
                invoice.failureCode === 'connection-setting-rejected'
                  ? copy.invoice.settingRejected.title
                  : copy.invoice.setupIncomplete.title,
                {
                  connection: invoicingConnection?.name ?? copy.invoice.setupIncomplete.thisConnection,
                },
              )}
            </strong>{' '}
            {resolveFailureCopy(invoice)}{' '}
            <Link
              className="button button--primary button--sm"
              to={`/connections/${invoice.connectionId}/edit`}
            >
              {copy.invoice.setupIncomplete.openSettings}
            </Link>
          </span>
        );
      }
      return (
        <span>
          <strong>{invoiceFailureHeadline}</strong>
          {/* The stored reason is PII-free by construction and, when the adapter
              vouched for it, carries the provider's own code - the one fact that
              says WHICH refusal this was. Skipped when the headline already IS
              the reason. */}
          {invoice.failureReason && invoice.failureReason !== invoiceFailureHeadline ? (
            <span className="text-muted" data-testid="invoice-failure-reason">
              {' '}
              {interpolate(copy.invoice.inDoubt.providerResponse, { reason: invoice.failureReason })}
            </span>
          ) : null}
        </span>
      );
    }
    if (invoiceDisplayStatus === 'in-doubt') {
      return (
        <span data-testid="invoice-unconfirmed">
          {documentCardCopy.doubtInvoice}
          {invoice.failureReason ? (
            <>
              {' '}
              <span className="text-muted" data-testid="invoice-failure-reason">
                {interpolate(copy.invoice.inDoubt.providerResponse, { reason: invoice.failureReason })}
              </span>
            </>
          ) : null}
        </span>
      );
    }
    return undefined;
  })();

  return (
    /*
      `sales-document-panel` / `sales-document-status` are the literal hooks
      `docs/plans/mockups/sales-document-tax-number-on-receipt.html` declares
      for this panel and its headline pill (#3196).
    */
    <section className="detail-section sales-document-panel" data-testid="sales-document-panel">
      {/* #2562 — the one live region for every wait/outcome announcement below.
          Visually hidden: the headline and the alerts already carry the same
          words for a sighted operator. */}
      <p className="sr-only" role="status">
        {liveAnnouncement}
      </p>

      {/* #2254 - the conflict is INFORMATIONAL, never a block. The document
          exists; the two systems simply disagree about the rate, and the shop's
          won. `Alert` gives a non-error tone `role="status"`, which is the right
          politeness level for an advisory nobody has to act on immediately. */}
      {conflictLines.length > 0 ? (
        <Alert tone="conflict">
          <strong>
            {copy.invoice.panel.conflictTitle}
          </strong>{' '}
          {interpolate(copy.invoice.panel.conflictLines, {
            lines: format.list(
              conflictLines.map((line) =>
                interpolate(copy.invoice.panel.conflictLine, {
                  line: line.name ?? line.sku ?? line.id,
                  shopRate: formatTaxRate(String(line.taxRate)),
                  channelRate: formatTaxRate(String(line.taxRateChannel)),
                }),
              ),
            ),
          })}
        </Alert>
      ) : null}

      {/* DEF-26 - the sale changed after its document was made. A pointer,
          not a verdict: whether a correction is due is the operator's call. */}
      {afterIssueAttention ? (
        <Alert tone="warning" data-testid="sales-document-after-issue-attention">
          <strong>{afterIssueAttention.short}.</strong> {afterIssueAttention.detail}
        </Alert>
      ) : null}

      {/* ══════════════════════ FILLED: invoice ══════════════════════ */}
      {showInvoiceSlot ? (
        <div className="doc-slot doc-slot--filled">
          {invoiceQuery.isError ? (
            <Alert tone="error">
              {copy.invoice.query.error}{' '}
              <Button tone="secondary" className="button--sm" onClick={() => void invoiceQuery.refetch()}>
                {copy.invoice.query.retry}
              </Button>
            </Alert>
          ) : null}

          {!invoiceQuery.isError && invoiceQuery.isLoading ? (
            <div className="sales-document-panel__skeleton" aria-hidden="true" />
          ) : null}

          {duplicateConnectionNames.length > 0 ? (
            <Alert tone="warning">
              <strong>
                {copy.invoice.panel.duplicateTitle}
              </strong>{' '}
              {interpolate(copy.invoice.panel.duplicateBody, {
                connections: format.list(duplicateConnectionNames),
              })}{' '}
              {copy.invoice.panel.duplicateAdvice}
            </Alert>
          ) : null}

          {/* One card for every status of the invoice: being issued, issued,
              waiting on or refused by KSeF, refused, in doubt. It reads the same
              resolver the bench does, so the two never name one document two ways. */}
          {invoiceSettled && invoice ? (
            <div className="sales-document-panel__body">
              {renderDocumentCard({
                input: toOrderSalesDocumentCardInput({
                  order,
                  invoice,
                  fiscalRegistrations: [],
                  role: cardRole,
                }),
                connection: invoicingConnection,
                providerName: invoicingConnection ? shortPlatformName(invoicingConnection.platformType) : null,
                handlers: invoiceHandlers,
                invoiceId: invoice.id,
                documentId: invoice.id,
                platformType: invoice.providerType,
                // Printing and opening the document are reads any office role may do; the handlers still gate sending and correcting.
                showActions: true,
                warehouseNode:
                  invoice.warehouseReleaseOutcome === 'released' && invoice.warehouseReleaseNumber ? (
                    <code>{invoice.warehouseReleaseNumber}</code>
                  ) : invoice.warehouseReleaseOutcome === 'not-released' ? (
                    <StatusBadge tone="warning" withDot>
                      {documentCardFacts.warehouseNot}
                    </StatusBadge>
                  ) : undefined,
                numberNode: invoice.providerInvoiceNumber ? (
                  <InvoicePdfLink
                    invoiceNumber={invoice.providerInvoiceNumber}
                    pdfUrl={invoice.pdfUrl}
                  />
                ) : undefined,
                issuedAtText: invoice.issuedAt ? format.dateTime(invoice.issuedAt) : null,
                calloutBody: invoiceCalloutBody,
                details:
                  invoiceDisplayStatus === 'issued' ? (
                    <>
                      {/* #3549 - did the document reach the marketplace order? */}
                      <InvoiceMarketplaceUploadStatus invoiceId={invoice.id} />
                      {InvoiceDetailSection && invoicingConnection ? (
                        <ProviderDetails
                          summary={interpolate(shipmentUiMessages.labelCard.details.summary, {
                            provider: shortPlatformName(invoicingConnection.platformType),
                          })}
                          sourceTag={shipmentUiMessages.labelCard.details.from}
                        >
                          <InvoiceDetailSection invoice={invoice} connection={invoicingConnection} />
                        </ProviderDetails>
                      ) : null}
                      {/* #3186 - "Why this kind?", kept beside "Why this document?". */}
                    </>
                  ) : undefined,
              })}

              {invoiceDisplayStatus === 'issued'
                ? technicalDetails(buildInvoiceFieldItems(invoice, showRegulatoryBadge, copy).details)
                : null}

              {/* #2558 - a correction is a NEW linked document, never a replacement:
                  the card's "Issue a correction" opens this flow. */}
              {InvoiceCorrectionFlow && invoicingConnection ? (
                <Dialog open={correctionOpen} onOpenChange={setCorrectionOpen}>
                  {/* Wide: the correction-line grid (#3090) is a 5-column table the
                      default 520px dialog crushes. */}
                  <DialogContent aria-describedby={undefined} className="dialog__content--wide">
                    <DialogTitle>{copy.invoice.correction.dialogTitle}</DialogTitle>
                    <InvoiceCorrectionFlow
                      invoice={invoice}
                      connection={invoicingConnection}
                      onClose={() => setCorrectionOpen(false)}
                      onCorrectionIssued={() => {
                        setCorrectionOpen(false);
                        void invoiceQuery.refetch();
                      }}
                    />
                  </DialogContent>
                </Dialog>
              ) : null}

              {invoiceDisplayStatus === 'failed' && canRetryInvoice(invoice) && invoiceWrite.visible ? (
                <p className="sales-document-panel__notice">
                  {invoice.failureCode === 'connection-setup-incomplete'
                    ? copy.invoice.setupIncomplete.retryHint
                    : copy.invoice.failed.retryHint}
                </p>
              ) : null}
              {invoiceDisplayStatus === 'failed' &&
              canRetryInvoice(invoice) &&
              invoiceWrite.visible &&
              switchTargetId !== null &&
              switchTarget ? (
                <div className="sales-document-panel__body">
                  <Alert tone="warning">
                    <strong>{copy.invoice.failed.switchWarnTitle}</strong>{' '}
                    {copy.invoice.failed.switchWarnBody}
                  </Alert>
                  <div className="sales-document-panel__actions">
                    <div className="sales-document-panel__connection">
                      <label className="sales-document-panel__connection-label" htmlFor="invoice-switch-connection">
                        {copy.invoice.failed.switchLabel}
                      </label>
                      <Select
                        id="invoice-switch-connection"
                        value={switchTarget.id}
                        onChange={(event) => setSwitchTargetId(event.target.value)}
                        aria-label={copy.invoice.failed.switchLabel}
                      >
                        {switchCandidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <span className="spacer" />
                    <Button tone="secondary" className="button--sm" onClick={() => setSwitchTargetId(null)}>
                      {copy.invoice.failed.switchCancel}
                    </Button>
                    <ReadOnlyLock active={invoiceWrite.demoReadOnly} message={demoReadOnlyActionMessage()}>
                      <Button
                        tone="primary"
                        className="button--sm"
                        onClick={() => issueOn(switchTarget)}
                        disabled={issueMutation.isPending || invoiceWrite.demoReadOnly}
                      >
                        {copy.invoice.failed.switchConfirm}
                      </Button>
                    </ReadOnlyLock>
                  </div>
                </div>
              ) : null}
              {lock?.isStale ? (
                <p className="sales-document-panel__notice">
                  {copy.invoice.lock.reconnectHint}
                </p>
              ) : null}
            </div>
          ) : null}

        </div>
      ) : null}

      {/* ══════════════════════ FILLED: fiscal receipt ══════════════════════ */}
      {showFiscalSlot ? (
        <div className="doc-slot doc-slot--filled">
          {fiscalQuery.isError ? (
            <Alert tone="error">
              {copy.fiscalReceipt.query.error}{' '}
              <Button tone="secondary" className="button--sm" onClick={() => void fiscalQuery.refetch()}>
                {copy.fiscalReceipt.query.retry}
              </Button>
            </Alert>
          ) : null}

          {!fiscalQuery.isError && fiscalQuery.isLoading ? (
            <div className="sales-document-panel__skeleton" aria-hidden="true" />
          ) : null}

          {/* #2559 - "already running" (a contended write, ADR-042) is a DIFFERENT
              fact from "I just triggered this": no elapsed counter and no
              keep-the-page-open instruction, because closing this tab cannot stop an
              attempt this session did not start. */}
          {contended ? (
            <Alert tone="info" title={copy.fiscalReceipt.contended.title}>
              {copy.fiscalReceipt.contended.body}
            </Alert>
          ) : null}

          {/* Nothing is running. Two states, two sentences, because they differ on
              whether the provider can already have been called - and an absence is
              not something this surface may assert on a guess. */}
          {fiscalProgress === 'stalled' ? (
            <Alert
              tone="warning"
              title={copy.fiscalReceipt.stalled.title}
            >
              {copy.fiscalReceipt.stalled.body}{' '}
              <Button
                tone="secondary"
                className="button--sm"
                disabled={registerMutation.isPending || !fiscalProgressConnectionId}
                onClick={() => handleRegister(fiscalProgressConnectionId)}
              >
                {copy.fiscalReceipt.action.retry}
              </Button>
            </Alert>
          ) : null}

          {fiscalProgress === 'interrupted' ? (
            <Alert
              tone="warning"
              title={copy.fiscalReceipt.interrupted.title}
            >
              {copy.fiscalReceipt.interrupted.body}{' '}
              <Button
                tone="secondary"
                className="button--sm"
                disabled={registerMutation.isPending || !fiscalProgressConnectionId}
                onClick={() => handleRegister(fiscalProgressConnectionId)}
              >
                {copy.fiscalReceipt.action.retry}
              </Button>
            </Alert>
          ) : null}

          {(fiscalSettled || receiptInFlight) && (fiscalRecord !== null || receiptInFlight) ? (
            <div className="sales-document-panel__body">
              {renderDocumentCard({
                input: toOrderSalesDocumentCardInput({
                  order,
                  invoice: null,
                  fiscalRegistrations: fiscalRecord ? [fiscalRecord] : [],
                  role: cardRole,
                  receiptInFlight,
                }),
                connection: fiscalConnection,
                providerName: fiscalConnection ? shortPlatformName(fiscalConnection.platformType) : null,
                handlers: fiscalHandlers,
                invoiceId: null,
                documentId: fiscalRecord?.id ?? null,
                platformType: fiscalRecord?.providerType ?? null,
                showActions: true,
                numberNode: fiscalRecord?.documentReference ? (
                  <code>{fiscalRecord.documentReference}</code>
                ) : undefined,
                issuedAtText: fiscalRecord?.registeredAt ? format.dateTime(fiscalRecord.registeredAt) : null,
                details:
                  fiscalRecord !== null && fiscalDisplayStatus === 'registered' && !receiptInFlight ? (
                    <>
                      {ReceiptDetailsSection && fiscalConnection ? (
                        <ProviderDetails
                          summary={interpolate(shipmentUiMessages.labelCard.details.summary, {
                            provider: shortPlatformName(fiscalConnection.platformType),
                          })}
                          sourceTag={shipmentUiMessages.labelCard.details.from}
                        >
                          <ReceiptDetailsSection record={fiscalRecord} connection={fiscalConnection} />
                          {/* The e-receipt link is a fact and an action of the provider's own details. */}
                          {fiscalRecord.artefacts && fiscalRecord.artefacts.length > 0 ? (
                            <FiscalArtefactList artefacts={fiscalRecord.artefacts} />
                          ) : null}
                        </ProviderDetails>
                      ) : fiscalRecord.artefacts && fiscalRecord.artefacts.length > 0 ? (
                        <FiscalArtefactList artefacts={fiscalRecord.artefacts} />
                      ) : null}
                    </>
                  ) : undefined,
                calloutBody: ((): ReactNode => {
                  if (receiptInFlight) {
                    // The work runs in the background since #2525, so this says what is
                    // true and nothing more: it continues, and it will be here. There is
                    // deliberately no estimate - OpenLinker hands the sale over and waits
                    // for one answer, observing nothing in between.
                    return fiscalCurrentAttemptNumber > 1
                      ? interpolate(fiscalCopy.pending.attempt, { n: fiscalCurrentAttemptNumber })
                      : copy.fiscalReceipt.pending.body;
                  }
                  if (fiscalRecord === null) return undefined;
                  if (fiscalDisplayStatus === 'rejected') {
                    // #3843: the cause and the provider's identifiers are for someone who
                    // acts on the order; the card shows a read-only role a pointer instead.
                    // The provider's own words are quoted, then the card's own "nothing was created" line.
                    return (
                      <span>
                        {fiscalRecord.failureReason && fiscalRecord.failureReason.trim() !== ''
                          ? `„${fiscalRecord.failureReason}”. `
                          : `${resolveFiscalFailureCopy(fiscalRecord)} `}
                        {documentCardCopy.rejectedFine}
                        <FiscalFailureDetails details={fiscalRecord.providerFailureDetails} />
                        <CopyFiscalFailureDetailsButton details={fiscalRecord.providerFailureDetails} />
                      </span>
                    );
                  }
                  // In doubt: the card's own sentence says what to do ("check with the provider before
                  // registering a second one"); the retry is withheld by the card, not by extra prose here.
                  return undefined;
                })(),
              })}

              {fiscalRecord !== null && fiscalDisplayStatus === 'registered' && !receiptInFlight
                ? technicalDetails(buildFiscalFieldItems(fiscalRecord, copy).details)
                : null}

              {fiscalRecord !== null &&
              fiscalDisplayStatus === 'rejected' &&
              !fiscalNextAttemptQueued &&
              !receiptInFlight &&
              (isAdmin || demoMode) ? (
                <p className="sales-document-panel__notice" data-testid="fiscal-register-again-hint">
                  {interpolate(fiscalCopy.rejected.registerAgainHint, {
                    n: fiscalRecord.attempt + 2,
                  })}
                </p>
              ) : null}
              <FiscalEarlierAttempts attempts={fiscalEarlierAttempts} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ══════════════════════ EMPTY: reason + available actions ══════════════════════ */}
      {showEmptyState && !routingHeld ? (
        <div className="doc-slot">
          {invoicingConnections.length === 0 && reauthConnections.length > 0 ? (
            <Alert tone="warning" title={copy.invoice.panel.reauthTitle}>
              {copy.invoice.panel.reauthBody}{' '}
              <Link className="button button--primary button--sm" to={`/connections/${reauthConnections[0].id}`}>
                {copy.invoice.panel.reauth}
              </Link>
            </Alert>
          ) : null}

          {/* #2807 - routing that failed to decide is the LEADING fact. The card
              states it (none, blocked, batch or request) with the primary remedy as
              its primary action; the reason-specific sentence from the persisted
              block reason replaces the generic body when there is one. */}
          {renderDocumentCard({
            input: toOrderSalesDocumentCardInput({
              order,
              invoice: null,
              fiscalRegistrations: [],
              role: cardRole,
              routedKind: order.salesDocument?.documentKind ?? null,
              unmatched: unmatched?.state ?? null,
            }),
            // A document that is on hold still has a decided route: the card names the connection it will be issued by.
            connection: matchedRuleConnection
              ? { platformType: matchedRuleConnection.platformType, name: matchedRuleConnection.name }
              : null,
            providerName: matchedRuleConnection ? shortPlatformName(matchedRuleConnection.platformType) : null,
            handlers: emptyHandlers,
            invoiceId: null,
            platformType: null,
            showActions: true,
            blockedItemName: rateLessLines[0]?.name ?? null,
            unmatchedItemName: unmatched?.itemName ?? null,
            // A missing VAT rate is worded by the card itself (it names the product); every other reason keeps its sentence.
            // ...except a delivery-charge rate block: the card's own sentence says a LINE has no rate, which is false there.
            calloutBody: blockCopy &&
              (!CARD_WORDED_BLOCKS.has(order.salesDocumentBlockReason ?? '') || missingRateScope === 'shipping') ? (
              <span>
                <strong>{blockCopy.title}</strong> {blockCopy.body}
                {setPrimaryTarget ? (
                  <>
                    {' '}
                    <Link to={`/connections/${setPrimaryTarget.id}/edit`}>
                      {copy.invoice.panel.setPrimary}
                    </Link>
                  </>
                ) : null}
              </span>
            ) : undefined,
          })}

          {/* #2254 (epic F6) - the return path. Every remedy in this epic leaves
              the app, is applied in a system OpenLinker does not read live, and
              returns the operator to a screen that still says the old thing.
              Without naming the latency, a correct fix looks like it did nothing
              and the operator concludes the product is broken.

              It links to the products list rather than opening a sync dialog
              here: the connection to sync is the SHOP that owns the product,
              which this panel does not know - it knows document connections. A
              control that synced the wrong connection would be worse than a link
              to the one screen that does know. */}
          {/* `taxRateState` is the param the products list reads (#2260 review);
              `taxRate` is the ORDERS list's own conflict filter, and pointing
              here at that one landed on the unfiltered catalogue with no signal
              the filter had been ignored. Only rendered for a LINE-scoped block:
              a delivery charge with nowhere to sit is not fixed in the
              catalogue, so the link would point at the wrong screen. */}
          {missingRateScope === 'lines' ? (
            <p className="panel-copy">
              {copy.invoice.panel.fixAndRecheck}{' '}
              <Link to="/products?taxRateState=missing">
                {copy.invoice.panel.fixAndRecheckAction}
              </Link>
            </p>
          ) : null}

          {/* #2254 - the shipping split preview lives HERE, not on the line-items
              panel, because shipping has no order line: it is composed when the
              document is. A single `waiting` row while any line rate is unknown,
              since one unknown makes the proportion uncomputable. */}
          {shippingSplitPreview}

          {invoiceQuery.isError ? (
            <Alert tone="error">
              {copy.invoice.query.error}{' '}
              <Button tone="secondary" className="button--sm" onClick={() => void invoiceQuery.refetch()}>
                {copy.invoice.query.retry}
              </Button>
            </Alert>
          ) : null}
          {fiscalQuery.isError ? (
            <Alert tone="error">
              {copy.fiscalReceipt.query.error}{' '}
              <Button tone="secondary" className="button--sm" onClick={() => void fiscalQuery.refetch()}>
                {copy.fiscalReceipt.query.retry}
              </Button>
            </Alert>
          ) : null}

          {missingNumbering && invoicingConnection ? (
            <Alert
              tone="warning"
              title={copy.invoice.numbering.missingTitle}
              action={
                <Link className="button button--primary button--sm" to={`/connections/${invoicingConnection.id}/numbering`}>
                  {copy.invoice.numbering.configure}
                </Link>
              }
            >
              {copy.invoice.numbering.missingBody}
            </Alert>
          ) : null}

          {/* #2809 review — the manual override is SECONDARY and collapsed, but
              this Alert is not an override control: it explains a HARD BLOCK
              (ADR-041 decision 11 / #2100 — a block is operator-visible, never
              buried). It stays outside the disclosure; only the action below it
              is demoted. */}
          {/* #2255 / #2252 - the same rule as the invoice, on the receipt
              path. The per-connection tax letter is NOT used to fill the
              gap: a receipt carrying an unconfirmed rate reaches the buyer
              and the daily report and cannot be recalled, so the accepted
              cost is late registration. */}
          {/* Gated on the REASON, not on a line count (#2260 review): the
              Register button below is disabled on the reason alone, and a
              dead control with nothing beside it reads as a bug. A
              shipping-scope block has no rate-less line to name, so it gets
              its own true sentence rather than a count it cannot support. */}
          {missingRateScope !== null ? (
            <Alert tone="error">
              <strong>
                {missingRateScope === 'shipping'
                  ? copy.fiscalReceipt.blockNoRateShippingTitle
                  : plural(rateLessLines.length, copy.fiscalReceipt.blockNoRateTitle)}
              </strong>{' '}
              {missingRateScope === 'shipping'
                ? copy.fiscalReceipt.blockNoRateShippingBody
                : copy.fiscalReceipt.blockNoRateBody}
            </Alert>
          ) : null}

          {/* #2807 — the manual override is a legitimate but SECONDARY path:
              closed by default behind a disclosure, mirroring the mockup
              (whose primary action is fixing routing, not overriding it per
              order) and the existing `routing-disclosure` pattern above. */}
          {(canIssueInvoiceManually || canRegisterReceiptManually) &&
          !ISSUE_NOW_BLOCKS.has(order.salesDocumentBlockReason ?? '') ? (
            <details
              className="sales-document-panel__routing-disclosure"
              data-testid="sales-document-why-connection"
              open={manualOpen}
              onToggle={(event) => setManualOpen(event.currentTarget.open)}
            >
              <summary>{copy.panel.manualOverride}</summary>

              {/* Issue-invoice affordance — the override (#2561): admin-only, and
                  refused once a hard block already says the manual path is
                  closed too. */}
              {canIssueInvoiceManually ? (
                <div className="sales-document-panel__actions sales-document-panel__actions--issue">
                  {showConnectionPicker ? (
                    <div className="sales-document-panel__connection">
                      <label className="sales-document-panel__connection-label" htmlFor="invoice-connection">
                        {copy.invoice.panel.issueOnLabel}
                      </label>
                      <Select
                        id="invoice-connection"
                        value={issuableConnection?.id ?? ''}
                        onChange={(event) => setPickedConnectionId(event.target.value || null)}
                        aria-label={copy.invoice.panel.issueOnLabel}
                      >
                        <option value="">{copy.invoice.panel.connectionPlaceholder}</option>
                        {invoicingConnections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {isPrimaryInvoicingConnection(c)
                              ? interpolate(copy.invoice.panel.primaryOption, { name: c.name })
                              : c.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}
                  <DocumentTypeSelect
                    value={documentType}
                    onChange={(next) => {
                      captureDemoEvent('demo_invoice_doctype_changed', { documentType: next });
                      setDocumentType(next);
                    }}
                    disabled={issueMutation.isPending || invoiceWrite.demoReadOnly}
                    className="sales-document-panel__doc-type"
                  />
                  {InvoiceIssueOptions && invoicingConnection ? (
                    <InvoiceIssueOptions
                      connection={invoicingConnection}
                      lines={snapshotItems.map((item) => ({
                        id: item.id,
                        name: item.name ?? null,
                        quantity: item.quantity,
                      }))}
                      value={issueOptions}
                      onChange={setIssueOptions}
                      disabled={issueMutation.isPending || invoiceWrite.demoReadOnly}
                    />
                  ) : null}
                  <ReadOnlyLock
                    active={invoiceWrite.demoReadOnly}
                    message={demoReadOnlyActionMessage()}
                    onLockedClick={() => captureDemoEvent('demo_invoice_issue_attempted', {})}
                  >
                    <Button
                      tone="primary"
                      onClick={handleIssue}
                      disabled={
                        issueMutation.isPending ||
                        invoiceWrite.demoReadOnly ||
                        invoicingConnection === null ||
                        issueRefusal !== null
                      }
                    >
                      {copy.invoice.action.issue}
                    </Button>
                  </ReadOnlyLock>
                  {/* The reason sits ON the control, not only in the alert above: a
                      disabled button with no explanation beside it reads as a bug. */}
                  {issueRefusal ? (
                    <span className="text-muted" style={{ fontSize: '0.82rem' }}>
                      {issueRefusal}
                    </span>
                  ) : null}
                  <p className="text-muted sales-document-panel__scope-note">
                    {copy.override.scopeNote}
                  </p>
                </div>
              ) : null}

              {/* Register-receipt affordance — the override (#2561), same gate. */}
              {canRegisterReceiptManually ? (
                <div className="sales-document-panel__actions">
                  <p className="panel-copy">
                    {copy.fiscalReceipt.notRegistered.body}
                  </p>
                  {fiscalCandidates.length > 1 ? (
                    <div className="sales-document-panel__connection">
                      <label className="sales-document-panel__connection-label" htmlFor="fiscal-connection">
                        {copy.fiscalReceipt.panel.registerOnLabel}
                      </label>
                      <Select
                        id="fiscal-connection"
                        value={defaultFiscalConnectionId}
                        onChange={(event) => setPickedFiscalConnectionId(event.target.value)}
                        aria-label={copy.fiscalReceipt.panel.registerOnLabel}
                      >
                        {fiscalCandidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}
                  <span className="spacer" />
                  {/* `canOverride` deliberately admits a demo viewer so the
                      affordance is discoverable (#1615), but the write behind it is
                      `@Roles('admin')` - so a demo non-admin gets the locked
                      treatment rather than a control that would 403. */}
                  <ReadOnlyLock
                    active={fiscalDemoReadOnly}
                    message={demoReadOnlyActionMessage()}
                    onLockedClick={() => captureDemoEvent('demo_fiscal_register_attempted', {})}
                  >
                    <Button
                      tone="primary"
                      disabled={
                        registerMutation.isPending || missingRateReason || fiscalDemoReadOnly
                      }
                      onClick={() => handleRegister(defaultFiscalConnectionId)}
                    >
                      {copy.fiscalReceipt.action.register}
                    </Button>
                  </ReadOnlyLock>
                  <p className="text-muted sales-document-panel__scope-note">
                    {copy.override.scopeNote}
                  </p>
                </div>
              ) : null}
            </details>
          ) : null}
        </div>
      ) : null}
      {/* #4437 - who issues the document and when, and why this document (the routing trace). */}
      {order.salesDocument?.trace ? (
        <OrderRoutingTraceSection
          facts={order.salesDocument.traceFacts ?? orderRoutingFacts(order)}
          trace={order.salesDocument.trace}
          issued={issuedRefOf(order.salesDocument)}
        />
      ) : null}
      {issueAcknowledgement.dialog}
      <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>{copy.email.dialogTitle}</DialogTitle>
          {showInvoiceSlot && invoice && invoiceDisplayStatus === 'issued' ? (
            <SendDocumentEmail
              kind="invoice"
              documentId={invoice.id}
              internalOrderId={order.internalOrderId}
              buyerEmail={parsedSnapshot.customerEmail ?? null}
              notReadyReason={
                // The mailer refuses a document the authority has not settled, so
                // the dialog says why instead of offering a send that is refused.
                invoice.regulatoryStatus === 'submitted' ||
                invoice.regulatoryStatus === 'pending-submission'
                  ? copy.email.notCleared
                  : null
              }
            />
          ) : fiscalRecord !== null && fiscalDisplayStatus === 'registered' ? (
            <>
              {/* #3551 - the mail carries OpenLinker's own summary, not the legal receipt. */}
              <p className="sales-document-panel__notice" data-testid="receipt-email-summary-note">
                {copy.fiscalReceipt.email.summaryNote}
              </p>
              <SendDocumentEmail
                kind="fiscal-receipt"
                documentId={fiscalRecord.id}
                internalOrderId={order.internalOrderId}
                buyerEmail={parsedSnapshot.customerEmail ?? null}
              />
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

/**
 * The lines with no tax rate, shaped for the remedy branches (#2254).
 *
 * "In the catalogue" is read off `productId`: a line OpenLinker resolved to an
 * internal product can be fixed in the shop that owns it, while a line that
 * resolved to none exists only as a marketplace offer - and fixing that offer
 * cannot release THIS order, because the marketplace stamped the rate at
 * purchase. Those are different instructions, so they cannot share a sentence.
 */
/**
 * What a fiscal registration request did, as a sentence for the live region
 * (#3960). Never "Registered.": the request only asks, and the receipt carries
 * the answer when it arrives.
 */
function announceFiscalRequest(
  accepted: AcceptedFiscalRegistration,
  copy: Messages['fiscalization']['announce'],
): string {
  switch (accepted.outcome) {
    case 'new-attempt':
      return accepted.attempt > 0
        ? interpolate(copy.newAttempt, { n: accepted.attempt + 1 })
        : copy.requested;
    case 'joined':
      return copy.joined;
    case 'redriven':
      return copy.redriven;
    case 'resumed':
      return copy.resumed;
    default:
      // An outcome this build does not know still answered a request.
      return copy.requested;
  }
}

function collectRateLessLines(items: readonly ParsedOrderItem[]): RateLessLine[] {
  return items
    .filter((item) => !item.taxRate)
    .map((item) => ({
      name: item.name ?? item.sku ?? item.productId ?? item.id,
      inCatalogue: Boolean(item.productId),
    }));
}

/**
 * The shipping line(s) the document will carry (#2254).
 *
 * Rendered on the sales-document panel rather than beside the order's line
 * items, because shipping has no order line: it exists only once a document is
 * being composed. One rate in the basket means one shipping line at that rate;
 * a mixed basket means several, split in proportion to line gross.
 *
 * A single unknown line rate collapses the whole thing to one `waiting` row.
 * Showing a partial split would state a proportion OpenLinker cannot compute,
 * and the document is held anyway.
 */
function renderShippingSplitPreview(
  items: readonly ParsedOrderItem[],
  totals: ParsedOrderTotals | undefined,
  deliveryLine: ResolvedDeliveryLine,
  isReceipt: boolean,
  copy: PanelCopy,
  format: Formatters,
): ReactElement | null {
  // Core splits the GROSS shipping by GROSS line weight; a net-priced source
  // carries the gross figures beside the net ones (#3909).
  const shipping = totals?.shippingGross ?? totals?.shipping ?? 0;
  if (!Number.isFinite(shipping) || shipping <= 0 || items.length === 0) return null;

  // Fixed mode is one line at the operator's rate and spread mode has no
  // delivery line at all, so neither splits across the basket.
  if (deliveryLine.rate === 'fixed' && deliveryLine.fixedRate !== undefined) {
    const baseName = isReceipt ? deliveryLine.name : deliveryLine.invoiceName;
    const name = isReceipt
      ? formatReceiptLineName(
          baseName,
          deliveryLine.fixedRate,
          deliveryLine.rateFormat,
          deliveryLine.rateLabel,
        )
      : baseName;
    return (
      <p className="panel-copy">
        {interpolate(copy.invoice.panel.shippingLine, {
          name,
          amount: format.money(shipping, totals?.currency),
          rate: formatTaxRate(deliveryLine.fixedRate),
        })}
      </p>
    );
  }
  if (deliveryLine.rate === 'spread') {
    return (
      <p className="panel-copy">
        {copy.invoice.panel.shippingSpread}
      </p>
    );
  }

  const anyUnknown = items.some((item) => !item.taxRate);
  if (anyUnknown) {
    return (
      <p className="panel-copy">
        {copy.invoice.panel.shippingSplitWaiting}
      </p>
    );
  }

  // The arithmetic is the document's own, not a lookalike: `splitShippingAcrossRates`
  // is the mirror of the core function the document is composed with, so the
  // parts previewed here add up to the shipping the buyer paid.
  const parts = splitShippingAcrossRates(
    shipping,
    items.map((item) => ({
      taxRate: item.taxRate ?? null,
      gross: (item.unitPriceGross ?? item.price) * item.quantity,
    })),
    minorUnitExponentFor(totals?.currency),
  );
  // `null` past the unknown-rate check means there was nothing to be
  // proportional to (every line grosses zero). Claim nothing rather than
  // preview a split that does not exist.
  if (parts === null || parts.length <= 1) return null;

  // Receipt lines carry the rate in the name (a printer binds a name to one
  // rate); an invoice line never does.
  const baseName = isReceipt ? deliveryLine.name : deliveryLine.invoiceName;
  const lineName = (taxRate: string): string =>
    isReceipt
      ? formatReceiptLineName(baseName, taxRate, deliveryLine.rateFormat, deliveryLine.rateLabel)
      : baseName;

  return (
    <p className="panel-copy">
      {interpolate(copy.invoice.panel.shippingSplit, {
        parts: format.list(
          parts.map((part) =>
            interpolate(copy.invoice.panel.shippingLine, {
              name: lineName(part.taxRate),
              amount: format.money(part.amount, totals?.currency),
              rate: formatTaxRate(part.taxRate),
            }),
          ),
        ),
      })}
    </p>
  );
}
