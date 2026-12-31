/**
 * Returns Feature Types
 *
 * Frontend transport types for the returns read API (#2334), consumed by the
 * returns list (#2335). Hand-written per the FE contract strategy; field names
 * mirror `ReturnListItemResponseDto` verbatim. All date fields are ISO 8601
 * strings, and every one of them is genuinely nullable — a null date means the
 * source reported no such instant, never "now" and never an empty string.
 *
 * @module apps/web/src/features/returns/api
 */
import type { ReturnStage } from '../lib/return-stage.types';
import type { ReturnSegment, ReturnSegmentCounts } from '../lib/return-segments';

/**
 * The attribution partition. FE mirror of the backend `ReturnBucketValues`
 * (`libs/core/src/returns/domain/types/return-bucket.types.ts`).
 *
 * `orphan` is not a soft "unmatched": it means OpenLinker could not name the
 * order the return belongs to, so every downstream trigger is blocked for it.
 * The copy module says so in the operator's words; this file only carries the
 * vocabulary.
 */
export const RETURN_BUCKET_VALUES = ['orphan', 'attributed'] as const;
export type ReturnBucket = (typeof RETURN_BUCKET_VALUES)[number];

/**
 * Coercion for an UNTRUSTED string — a hand-edited search param, not a value
 * that has already been through the backend's validator. An unrecognised value
 * must be ignored rather than forwarded: the API validates `bucket` with
 * `@IsIn`, so passing a junk value through would 400 the whole page over a
 * typo in the URL bar.
 */
export function isReturnBucket(value: string | null | undefined): value is ReturnBucket {
  return value !== null && value !== undefined
    && (RETURN_BUCKET_VALUES as readonly string[]).includes(value);
}

/**
 * FE mirror of the backend `ReturnOriginValues`. Not on the feature barrel:
 * nothing outside the schema's own `z.enum` reads the runtime array, and
 * publishing a vocabulary no consumer uses invites one to be added without the
 * mirror discipline that would keep it in step with core.
 */
export const RETURN_ORIGIN_VALUES = ['source_ingested', 'operator_authored'] as const;
export type ReturnOrigin = (typeof RETURN_ORIGIN_VALUES)[number];

/**
 * Page size for `/returns`. The backend caps `limit` at 100 (`@Max(100)` on
 * `ListReturnsQueryDto`); a higher value is an HTTP 400, so the cap is mirrored
 * here rather than discovered at runtime.
 */
export const RETURNS_PAGE_SIZE = 20;
export const RETURNS_MAX_LIMIT = 100;

/**
 * One list row.
 *
 * Carries no `lines` — the backend list read hydrates none, deliberately, so a
 * `lines: []` here would be a promise the query never fills and a consumer
 * would render it as "this return has no lines".
 */
/**
 * The per-return counter rollup the derived stage is computed from (#2377).
 *
 * Mirrors `ReturnCountersDto`. Always present on a parsed row — a server that
 * omits it yields zeroes rather than dropping the return, because losing a row
 * over a missing projection is worse than showing it as `Awaiting parcel`.
 */
export interface ReturnCounters {
  lineCount: number;
  notReturnedLineCount: number;
  quantityAdvised: number;
  /** Advised units on lines written off as never arriving. Subtracted to give "still expected". */
  notReturnedQuantityAdvised: number;
  quantityReceived: number;
  quantityRestocked: number;
  quantityScrapped: number;
}

export interface ReturnListItem {
  id: string;
  sourceConnectionId: string;
  externalReturnId: string | null;
  /** The order this return belongs to. Null exactly when `bucket` is `orphan`. */
  internalOrderId: string | null;
  /** The source's own order reference, verbatim. */
  externalOrderId: string | null;
  origin: ReturnOrigin;
  bucket: ReturnBucket;
  /** The SOURCE's own status word, verbatim. Null means the source said nothing. */
  rawStatus: string | null;
  openedAt: string | null;
  authorizedAt: string | null;
  declinedAt: string | null;
  closedAt: string | null;
  /** #4624: when OpenLinker first saw the channel report the return cancelled. */
  sourceCancelledAt: string | null;
  /** `complaint` for a defect claim (#4624 E4). Absent from an older API reads as `return`. */
  kind?: 'return' | 'complaint';
  complaint?: ReturnComplaint | null;
  /** #4624 E5: the replacement order of an exchange. */
  exchange?: { connectionId: string; externalOrderId: string | null; requestedAt: string; createdAt: string | null } | null;
  createdAt: string;
  updatedAt: string;
  /** The rollup `deriveReturnStage` reads. See {@link ReturnCounters}. */
  counters: ReturnCounters;
  /**
   * Does this return hold a restock the master refused that nobody attested
   * (#2381)?
   *
   * A SIBLING of `counters`, never a member — the derived stage computes from
   * counters alone (#2377). **`null` means NOT REPORTED**, and is the only
   * honest third state: `false` asserts the operator's stock is fine, and
   * `true` would cry wolf on every row of an unreadable page. `null` renders no
   * badge and is counted through the list's `droppedCount`.
   */
  restockBlocked: boolean | null;
  /** What the row shows (#4624 E7); absent when the server did not send it. */
  summary?: ReturnListSummary;
}

/**
 * How many returns sit in each derived stage (#2377), scoped with `stage`
 * REMOVED from the caller's filters — the same rule {@link ReturnBucketCounts}
 * states for `bucket`, so the chip for the stage you are not looking at stays
 * truthful.
 */
export interface ReturnStageCounts {
  total: number;
  byStage: Record<ReturnStage, number>;
}

/**
 * The attribution partition over the caller's filters with `bucket` REMOVED.
 * This — never {@link PaginatedReturns.total} — is what the filter chips read,
 * so the chip for the bucket you are not looking at stays truthful.
 */
export interface ReturnBucketCounts {
  total: number;
  orphan: number;
  attributed: number;
}

export interface PaginatedReturns {
  items: ReturnListItem[];
  /**
   * Rows matching this request's filters, `bucket` INCLUDED — the number the
   * page paginates against. Deliberately distinct from `counts.total`; see
   * {@link ReturnBucketCounts}.
   */
  total: number;
  limit: number;
  offset: number;
  counts: ReturnBucketCounts;
  stageCounts: ReturnStageCounts | null;
  segmentCounts: ReturnSegmentCounts | null;
  /** The list tabs (#4624): scoped with `tab` removed; null when not sent. */
  tabCounts: ReturnTabCounts | null;
}

export const RETURN_LIST_TAB_VALUES = ['todo', 'dispute', 'transit', 'closed'] as const;
export type ReturnListTab = (typeof RETURN_LIST_TAB_VALUES)[number];
export type ReturnTabCounts = Record<ReturnListTab, number>;

/** What a list row shows about a return (#4624 E7), read from its lines and order. */
export interface ReturnListSummary {
  /** The number the operator knows the return by. */
  number: string;
  product: string | null;
  more: number;
  imageUrl: string | null;
  /** Gross, for the announced units; null when a line has no price. */
  amount: number | null;
  currency: string | null;
  buyer: string | null;
  /** ISO. Refund due by; null for a complaint, before arrival, and once money moved. */
  refundDueAt: string | null;
}

/**
 * Whether ANY connection's adapter declares returns ingestion. Resolved from
 * adapter manifests server-side — it is a fact about the deployment's
 * configuration, not about the operator's data.
 */
export interface ReturnIngestionAvailability {
  configured: boolean;
  connectionIds: string[];
}

/** Every field optional; an absent field does not filter. */
export interface ReturnFilters {
  sourceConnectionId?: string;
  /** Every connection of one sales space. */
  salesSpaceId?: string;
  bucket?: ReturnBucket;
  /**
   * One order's returns (#2640) — the order-detail returns panel.
   *
   * A separate dimension from `bucket`, mirroring `ReturnListFilter`: it is
   * never written as `bucket: 'attributed'` on the caller's behalf.
   */
  internalOrderId?: string;
  createdFrom?: string;
  createdTo?: string;
  /** #2378 — the worklist strip. One dimension; never translated into `bucket`. */
  segment?: ReturnSegment;
  stage?: ReturnStage;
  money?: ReturnMoneyState;
  reason?: ReturnLineReason;
  /** The SOURCE's own opened instant — never OpenLinker's ingestion clock. */
  openedFrom?: string;
  openedTo?: string;
  /** #4624 E7: one list tab. */
  tab?: ReturnListTab;
  /** #4624 E7: number, reference, SKU or product name. */
  search?: string;
}

/** Coercion for an UNTRUSTED money-state param. */
export function isReturnMoneyState(
  value: string | null | undefined
): value is ReturnMoneyState {
  return (
    value !== null &&
    value !== undefined &&
    (RETURN_MONEY_STATE_VALUES as readonly string[]).includes(value)
  );
}

/**
 * Coercion for an UNTRUSTED reason param.
 *
 * Reuses `RETURN_LINE_REASON_VALUES` — the vocabulary already mirrored for the
 * line chips — rather than declaring a second copy. Returns-by-reason and
 * refunds-by-reason report on ONE axis by construction, and two FE copies of it
 * would be exactly the drift that promise exists to prevent.
 */
export function isReturnLineReason(
  value: string | null | undefined
): value is ReturnLineReason {
  return (
    value !== null &&
    value !== undefined &&
    (RETURN_LINE_REASON_VALUES as readonly string[]).includes(value)
  );
}

export interface ReturnPagination {
  limit?: number;
  offset?: number;
}

/**
 * Per-line vocabulary. FE mirrors of the core unions
 * (`libs/core/src/returns/domain/types/return-line.types.ts`) and of
 * `RefundReasonValues` (`@openlinker/core/orders/types`), which the returns
 * context reuses verbatim so returns-by-reason and refunds-by-reason report on
 * one axis rather than two an analyst has to reconcile.
 *
 * **Declared but undriven in Wave 1c.** Nothing writes a custody or money
 * transition yet, so every line arrives at its default. The detail renders the
 * chips anyway, saying they are not tracked yet — hiding them would mean Wave 2
 * has to add a column rather than light one up, and would also hide from the
 * operator that OpenLinker is not yet following the parcel.
 */
export const RETURN_CUSTODY_STATE_VALUES = [
  'advised',
  'in_transit',
  'received',
  'disposed',
  'not_returned',
] as const;
export type ReturnCustodyState = (typeof RETURN_CUSTODY_STATE_VALUES)[number];

export const RETURN_MONEY_STATE_VALUES = [
  'not_refundable',
  'pending',
  'triggered',
  'refunded',
  'denied',
  'in_doubt',
] as const;
export type ReturnMoneyState = (typeof RETURN_MONEY_STATE_VALUES)[number];

export const RETURN_DISPOSITION_VALUES = ['restock', 'scrap'] as const;
export type ReturnDisposition = (typeof RETURN_DISPOSITION_VALUES)[number];

export const RETURN_LINE_REASON_VALUES = [
  'withdrawal',
  'defective',
  'not_as_described',
  'wrong_item',
  'other',
] as const;
export type ReturnLineReason = (typeof RETURN_LINE_REASON_VALUES)[number];

/**
 * One returned line.
 *
 * `resolvedOrderLineId` is nullable BY DESIGN and null is a real state: OL has
 * no order-lines table to point at, so a line it could not match still
 * describes a real parcel. A consumer renders that explicitly, never as a
 * blank.
 *
 * The three union-typed fields widen to `| string` because a value this build
 * does not recognise must still render — dropping the whole line over an
 * unfamiliar chip would hide a parcel. See `parseReturnDetail`.
 */
export interface ReturnLine {
  id: string;
  lineIndex: number;
  externalLineId: string | null;
  resolvedOrderLineId: string | null;
  offerId: string | null;
  sku: string | null;
  name: string | null;
  reason: ReturnLineReason | string;
  quantityAdvised: number;
  quantityReceived: number;
  quantityRestocked: number;
  quantityScrapped: number;
  custodyState: ReturnCustodyState | string;
  moneyState: ReturnMoneyState | string;
  disposition: ReturnDisposition | string | null;
  receivedAt: string | null;
  disposedAt: string | null;
  note: string | null;
  /** The source's own reason code and label (#4624). Optional so older fixtures still type-check. */
  sourceReasonCode?: string | null;
  sourceReasonLabel?: string | null;
  /** #4624 E2: the marketplace commission claim, verbatim. Optional for older fixtures. */
  commissionClaimId?: string | null;
  commissionClaimStatus?: string | null;
  commissionClaimedAt?: string | null;
}

/**
 * Why the source cannot be asked to decline — mirror of core's
 * `ReturnDeclineUnsupportedReasonValues`.
 *
 * Deliberately does NOT carry the orphan case: that is `bucket`, and a second
 * spelling here would be a second definition of orphan.
 */
export const RETURN_DECLINE_UNSUPPORTED_REASON_VALUES = [
  'no-source-return-id',
  'source-declares-no-decline',
] as const;
export type ReturnDeclineUnsupportedReason =
  (typeof RETURN_DECLINE_UNSUPPORTED_REASON_VALUES)[number];

/**
 * Whether the decline write may be offered, resolved SERVER-side.
 *
 * Never re-derived in the browser: deriving it here fails in the wrong
 * direction — offering an action the source cannot perform. `supported: true`
 * is a declaration read from adapter metadata, not a promise; the 400 from the
 * write remains the authority, so the mutation's error path still handles it.
 *
 * `reason` widens to `| string` so a value this build predates is reported as
 * unrecognised rather than collapsing into "no reason given".
 */
export interface ReturnDeclineAvailability {
  supported: boolean;
  reason: ReturnDeclineUnsupportedReason | string | null;
}

/**
 * Whether OpenLinker can approve this return (#4624): always for one an
 * operator recorded, and for a channel return only when the channel takes an
 * approval (Shopify `returnApproveRequest`). Resolved server-side.
 */
export interface ReturnAuthorizeAvailability {
  supported: boolean;
  reason: 'no-source-return-id' | 'source-declares-no-authorize' | string | null;
}

/** The hydrated aggregate: the list header, its lines, and the decline fact. */
/**
 * Where a restock WOULD land, mirror of core's `ReturnRestockTargetStatus`.
 *
 * The three non-resolved values are the same vocabulary a blocked restock
 * records, deliberately. `ambiguous-inventory-master` means the restock will be
 * BLOCKED, not routed to a first candidate — so it must never be rendered as a
 * destination.
 */
export const RETURN_RESTOCK_TARGET_STATUS_VALUES = [
  'resolved',
  'ambiguous-inventory-master',
  'no-inventory-master',
  'adapter-unresolved',
  'no-position',
  'unattributed-owner',
  'ambiguous-owner',
] as const;
export type ReturnRestockTargetStatus = (typeof RETURN_RESTOCK_TARGET_STATUS_VALUES)[number];

export interface ReturnRestockTarget {
  status: ReturnRestockTargetStatus;
  /** Set only when `status` is `resolved`. `null` is "not reported", never a name. */
  connectionId: string | null;
  connectionName: string | null;
  /** Set only on `ambiguous-inventory-master` (connections) or `ambiguous-owner` (owners). */
  candidateCount: number | null;
  /**
   * #4624: the master is this return's own source and can restock a return
   * handled in its own admin, so the dispose form warns before restocking.
   */
  sourceRestocksOnReturn?: boolean;
}

/** A refused restock, keyed to its LINE — see `returnLineId`. */
export interface ReturnRestockBlock {
  eventId: string;
  /**
   * NOT derivable from `sku`: two lines of one return can share one, and keying
   * a per-line notice by sku would render one line's block under another's.
   */
  returnLineId: string;
  quantity: number;
  sku: string | null;
  reason: string;
  detail: string | null;
  connectionId: string | null;
  connectionName: string | null;
  state: string;
}

/**
 * A recorded operator attestation.
 *
 * `actorUserId` is an ID and must never render as a name — nothing resolves one.
 * A surface says "by you" when it matches the session user, "by another
 * operator" otherwise.
 */
export interface ReturnRestockAttestation {
  eventId: string;
  returnLineId: string;
  quantity: number;
  actorUserId: string | null;
  occurredAt: string;
  note: string | null;
}

/** A refund recorded against this return. */
export interface ReturnRefund {
  id: string;
  /** A decimal STRING — money never round-trips through a float. */
  amount: string;
  currency: string;
  reason: string;
  note: string | null;
  recordedAt: string;
  /**
   * Who moved the money. `operator_out_of_band` means OpenLinker did not, and
   * the panel must say so rather than implying a transfer.
   */
  executedBy: string;
}

/** One invoice line a returned line might have come from (#2382). */
export interface ReturnCorrectionCandidate {
  /** A 1-based ARRAY POSITION into the issued-line snapshot, not an id. */
  originalLineNumber: number;
  name: string;
  quantity: number;
  unitPriceGross: number;
  taxRate: string;
}

export interface ReturnCorrectionProposalLine {
  returnLineId: string;
  lineIndex: number;
  name: string | null;
  sku: string | null;
  quantityDisposed: number;
  status: string;
  /** Every candidate, on an ambiguous line. None is preselected. */
  candidates: ReturnCorrectionCandidate[];
  selectedOriginalLineNumber: number | null;
  newQuantity: number | null;
  noMatchReason: string | null;
  noMatchExplanation: string | null;
  /** Evidence that the choice changes the amount — never a tie-break. */
  candidatesPriceOrRateDiffer: boolean;
  /** Part of this line came back as bundle components (#3933): credited as an amount. */
  componentCredit?: { units: number; amountGross: number; variantIds: string[] } | null;
}

export interface ReturnCorrectionProposal {
  returnId: string;
  internalOrderId: string;
  invoiceRecordId: string;
  invoiceConnectionId: string;
  invoiceDocumentNumber: string | null;
  currency: string;
  lines: ReturnCorrectionProposalLine[];
  /**
   * The invoice's delivery charge (#3290). `creditable` lists the line(s) an
   * operator may choose to credit; any other status says why there is none.
   * An absent field (older API) reads as `unidentifiable`.
   */
  delivery: { status: string; candidates: ReturnCorrectionCandidate[] };
}

export interface ReturnCorrectionProposalResult {
  /** `proposed`, or a named reason there is nothing to correct. */
  outcome: string;
  proposal: ReturnCorrectionProposal | null;
  /**
   * The ADR-044 change-proposal row id. Always `null` on the GET preview (it
   * persists nothing) and on any outcome with nothing to confirm.
   */
  changeId: string | null;
  /**
   * `false` when an identical open proposal was reused rather than opened.
   * Meaningless on the GET preview, which never opens or reuses a row.
   */
  opened: boolean;
}

export interface ReturnDetail extends ReturnListItem {
  lines: ReturnLine[];
  /**
   * #4624: the refusal OpenLinker sent, with its reason and the message to the
   * buyer. `null` when OpenLinker sent none; optional for older fixtures.
   */
  decline?: { reasonCode: string; reason: string | null; comment: string | null } | null;
  declineAvailability: ReturnDeclineAvailability;
  authorizeAvailability: ReturnAuthorizeAvailability;
  /** #4624 E2: whether the channel takes a commission claim. Optional for older fixtures. */
  commissionClaimSupported?: boolean;
  /** #4695: whether the channel pays a refund later and can be asked about it. */
  refundPaymentSupported?: boolean;
  /**
   * Where a restock would land, PER LINE (#2380, widened #3486/#3498 review).
   * Keyed by return-line id — never one shared answer for the whole return,
   * because with several `InventoryMaster` connections the owner is resolved
   * per line from position provenance, and two lines can legitimately
   * restock into two different connections. Never derived client-side: the
   * resolver's candidate ordering is not reproducible here, so a local pick
   * could name a connection the write never touches.
   */
  restockTargets: Record<string, ReturnRestockTarget>;
  /**
   * Refused restocks nobody has attested yet (#2381). The source for the
   * persistent per-line notice — NOT the dispose response, which describes an
   * ACTION and vanishes on reload.
   */
  restockBlocks: ReturnRestockBlock[];
  /**
   * Attestations already recorded — the terminal state of the remediation loop.
   *
   * Disjoint from `restockBlocks` by construction: attesting flips the act out
   * of the blocked set, so a line appears in at most one at a time.
   */
  restockAttestations: ReturnRestockAttestation[];
  /**
   * Refunds linked to THIS return, newest first (#2382).
   *
   * Read by return id, never by order id: an orphan return has no order to
   * filter by, and an order carrying two returns would cross-attribute.
   */
  refunds: ReturnRefund[];
  /**
   * The ORDER's currency, so the refund form can lock its input to a real value.
   *
   * `null` on an orphan. The form then REFUSES rather than accepting a typed
   * currency — nothing downstream catches a wrong one, so the lock is the whole
   * protection.
   */
  orderCurrency: string | null;
  /** Lines the server sent that this build could not read. Reported, never hidden. */
  droppedLineCount: number;
}

/** The counters and states a custody write reports back for the line it moved. */
export interface ReturnLineCounters {
  id: string;
  quantityAdvised: number;
  quantityReceived: number;
  quantityRestocked: number;
  quantityScrapped: number;
  custodyState: string;
  moneyState: string;
  disposition: string | null;
  receivedAt: string | null;
  disposedAt: string | null;
}

export interface ReceiveReturnLineInput {
  quantity: number;
  note?: string;
}

export interface DisposeReturnLineInput {
  quantity: number;
  disposition: ReturnDisposition;
  note?: string;
  /** Bundle lines only (#3933): the component variants that came back. Absent means all. */
  returnedVariantIds?: string[];
  /** Retry a restock the master definitely refused, after fixing the cause (#4624). */
  retryBlocked?: boolean;
}

export interface BundleReturnComponent {
  variantId: string;
  sku: string | null;
  perUnit: number;
  standaloneUnitPriceGross: number | null;
  shareGross: number | null;
  shareBasis: string | null;
}

/** What a (partial) return of a bundle line is worth. A read; nothing is written. */
export interface BundleReturnPreview {
  isBundle: boolean;
  paidPerUnitGross: number | null;
  components: BundleReturnComponent[];
  /** `no-split-basis` or `bad-total`; null when the split could be computed. */
  splitRefusal: string | null;
  splitRefusalVariantIds: string[];
  returnedShareGross: number | null;
  /** The Allegro formula as a hint. Never applied by default. */
  allegroRefundHintGross: number | null;
}

/** The Allegro formula as a hint for a partially returned bundle (#3933). */
export interface BundleRefundHint {
  applicable: boolean;
  hintGross: number | null;
  paidForSetGross: number | null;
  keptStandaloneGross: number | null;
}

export interface ReturnOrderLineCandidate {
  id: string;
  price: number;
  quantity: number;
  sku: string | null;
}

export interface ReturnOrderLineSuggestion {
  candidates: ReturnOrderLineCandidate[];
  suggestedOrderLineId: string | null;
  basis: string | null;
  alreadyResolvedOrderLineId: string | null;
}

export interface ConfirmReturnRefundInput {
  amount: string;
  currency: string;
  reason: string;
  note?: string;
  /** Record a refund past the order's total (#3289). Per request only. */
  acknowledgeAboveCeiling?: boolean;
}

export interface ConfirmReturnRefundResult {
  moneyState: string;
  claimedLineIds: string[];
  moneyMoved: boolean;
  /**
   * Whether the linked `RefundRecord` was written.
   *
   * **`false` on a 2xx is a real outcome, not a failure** (#2376): the money
   * state settled durably and reporting an error would send the operator into a
   * retry that answers 409. The panel renders the distinction rather than a
   * plain success.
   */
  refundRecordWritten: boolean;
  refundRecordId: string | null;
  /** The channel's own words about the refund, verbatim (#4624 E2). */
  providerMessage: string | null;
}

export interface AttestReturnLineStockInput {
  note?: string;
}

export interface AttestReturnLineStockResult {
  line: ReturnLineCounters;
  /** One attestation act per outstanding act it resolved. */
  eventIds: string[];
}

export interface MarkReturnLineNotReturnedInput {
  note?: string;
}

/**
 * What the master write did, when it did not land.
 *
 * **Never an error** — the disposition succeeded and is recorded; it is the
 * stock write that did not. Present only on a refused or unobserved restock,
 * `null` on every scrap and every applied one.
 */
export interface ReturnRestockBlocked {
  eventId: string;
  quantity: number;
  sku: string | null;
  reason: string;
  detail: string | null;
  connectionId: string | null;
  connectionName: string | null;
  state: string;
}

export interface ReceiveReturnLineResult {
  line: ReturnLineCounters;
  eventId: string;
}

export interface DisposeReturnLineResult {
  line: ReturnLineCounters;
  eventId: string;
  restockBlocked: ReturnRestockBlocked | null;
  /** Bundle restocks (#3933): every component whose write was refused. */
  restockBlockedComponents: ReturnRestockBlocked[];
}

export interface MarkReturnLineNotReturnedResult {
  line: ReturnLineCounters;
  eventId: string;
}

/**
 * How a decline attempt ended — mirror of core's `DeclineReturnOutcomeValues`.
 *
 * `decline-sent` is the one that must never render as "declined": the source
 * accepted the request and reported no instant, so `declinedAt` stays null
 * (returns spec §5.6 / US-3 — a 2xx alone never displays as declined by the
 * source).
 */
export const DECLINE_RETURN_OUTCOME_VALUES = [
  'declined',
  'decline-sent',
  'already-declined',
  'in-flight',
  'refused',
] as const;
export type DeclineReturnOutcome = (typeof DECLINE_RETURN_OUTCOME_VALUES)[number];

export const ReturnDeclineReasonValues = [
  'damaged',
  'wrong_item',
  'business_buyer',
  'late',
  'other',
  'replacement_sent',
  'repaired',
  'part_sent',
] as const;
/** OpenLinker's own reason; the channel's adapter turns it into its code (#4624 E4). */
export type ReturnDeclineReason = (typeof ReturnDeclineReasonValues)[number];

export interface DeclineReturnInput {
  reason: ReturnDeclineReason;
  comment?: string;
}

export interface DeclineReturnResult {
  outcome: DeclineReturnOutcome | string;
  changeId: string | null;
  /** The SOURCE's own instant, or null — never OpenLinker's clock. */
  declinedAt: string | null;
  /** Present only for `refused`. The source's own words, rendered verbatim. */
  refusalReason: string | null;
}

/**
 * How an authorize attempt ended — mirror of core's `AuthorizeReturnOutcomeValues`.
 *
 * `already-authorized` is a SUCCESS, not a refusal — the act is idempotent, so
 * a caller must not render it as an error.
 */
export const AUTHORIZE_RETURN_OUTCOME_VALUES = ['authorized', 'already-authorized'] as const;
export type AuthorizeReturnOutcome = (typeof AUTHORIZE_RETURN_OUTCOME_VALUES)[number];

/**
 * Coercion for a value read off the wire — `outcome` is parsed as `z.string()`
 * (a build-predates-the-value must still round-trip; see
 * `return-write.schema.ts`), so this is what lets a caller branch on
 * `already-authorized` — a SUCCESS, never an error — without re-deriving the
 * membership test at each call site.
 */
export function isAuthorizeReturnOutcome(
  value: string | null | undefined,
): value is AuthorizeReturnOutcome {
  return (
    value !== null &&
    value !== undefined &&
    (AUTHORIZE_RETURN_OUTCOME_VALUES as readonly string[]).includes(value)
  );
}

export interface AuthorizeReturnResult {
  outcome: AuthorizeReturnOutcome | string;
  /** The ADR-044 change-proposal row this act was recorded as. */
  changeId: string | null;
  /** OpenLinker's own instant — this write crosses no source boundary. */
  authorizedAt: string | null;
}

export interface MatchReturnToOrderInput {
  /**
   * The internal OpenLinker order id, never a number an operator types. Proved
   * through `identifier_mappings` — an id OpenLinker never minted is refused
   * with `reason: 'unknown-order'` (400).
   */
  internalOrderId: string;
}

export interface MatchReturnToOrderResult {
  returnId: string;
  /**
   * The attributed order. Attribution is MONOTONIC — there is no unmatch, so
   * this value can be filled in once and never changed.
   */
  internalOrderId: string | null;
  /** ISO-8601. Null when no operator matched it. */
  matchedAt: string | null;
}

/**
 * One line of an operator-authored return, mirroring `RecordReturnLineDto`.
 *
 * `reason` widens to `| string` even though the backend validates it against
 * the closed `RefundReasonValues` — a caller composing this input already read
 * the vocabulary off `ReturnLineReason`, and widening here only protects a
 * value this build predates from failing to compile, never from failing the
 * request.
 */
export interface RecordReturnLineInput {
  sku?: string | null;
  name?: string | null;
  reason: ReturnLineReason | string;
  quantityAdvised: number;
  note?: string | null;
}

export interface RecordReturnInput {
  /** The order this return is recorded against. */
  internalOrderId: string;
  /**
   * The channel the return is recorded against. REQUIRED and validated
   * server-side, never guessed — OpenLinker checks the order actually maps
   * there.
   */
  sourceConnectionId: string;
  lines: RecordReturnLineInput[];
  /** Record it even when more units of a line would come back than were sold (#4624). */
  acknowledgeOverReturn?: boolean;
  /** #4624 E4: record a complaint (answer due in 14 days) instead of a return. */
  kind?: 'complaint';
}

export interface RecordReturnResult {
  returnId: string;
  internalOrderId: string | null;
  /** Always `operator_authored` on this route. */
  origin: ReturnOrigin | string;
  /** ISO-8601. */
  openedAt: string;
}

/**
 * One entry on the order timeline's returns half (#2383).
 *
 * `source` says WHERE it came from (`custody_act` | `record_status` | `refund`),
 * `kind` says what happened in that source's own vocabulary. Both are plain
 * strings so a value this build predates still renders.
 */
export interface ReturnTimelineEntry {
  id: string;
  source: string;
  kind: string;
  /** ISO-8601. Never null — every source supplies an instant. */
  occurredAt: string;
  returnId: string;
  externalReturnId: string | null;
  returnOrigin: string;
  /** Resolved server-side. `null` renders the unknown-connection copy, never an id. */
  sourceConnectionName: string | null;
  actorUserId: string | null;
  quantity: number | null;
  restockState: string | null;
  disposition: string | null;
  /** WHAT moved the money (ADR-056), never who. */
  refundExecutedBy: string | null;
  amount: string | null;
  currency: string | null;
}

/** One line's commission claim answer (#4624 E2). */
export interface CommissionClaimLineResult {
  lineId: string;
  outcome: string;
  claimId: string | null;
  status: string | null;
  message: string | null;
}

export interface CommissionClaimResult {
  supported: boolean;
  lines: CommissionClaimLineResult[];
}

/** A complaint's state (#4624 E4). Vocabulary mirrors core's return-complaint.types. */
export interface ReturnComplaint {
  deadlineAt: string | null;
  deadlineEffect: 'deemed-accepted' | 'channel-decides' | string | null;
  customerWants: ComplaintRemedy | string | null;
  /** `false` when the channel has no question about the item (#4695). Absent on an older server. */
  asksItemReturn?: boolean;
  itemReturn: ComplaintItemReturn | string | null;
  itemReturnAt: string | null;
  decision: ComplaintDecision | string | null;
  decisionAt: string | null;
  decisionMessage: string | null;
}

/** One reject reason of the channel, in its own words (#4695). */
export interface ComplaintRejectChoice {
  code: string;
  label: string;
}

export type ComplaintRemedy = 'repair' | 'exchange' | 'refund' | 'partial_refund';
export type ComplaintDecision = ComplaintRemedy | 'reject';
export type ComplaintItemReturn = 'free_label' | 'seller_label' | 'custom' | 'not_required';

export interface DecideComplaintInput {
  decision: ComplaintDecision;
  message: string;
  partialRefundAmount?: string;
  partialRefundCurrency?: string;
  rejectReason?: string;
}

/** `GET /returns/report` (#4624 E7). */
export interface ReturnReport {
  days: number;
  returnCount: number;
  units: number;
  /** Returned over sold units, percent; null when sales could not be read. */
  returnRate: number | null;
  byReason: Array<{ reason: string; units: number; share: number }>;
  topProducts: Array<{ productId: string; name: string | null; imageUrl: string | null; units: number; returnRate: number | null; reason: string | null }>;
  openToReceiveHours: number | null;
  receiveToRefundHours: number | null;
}
