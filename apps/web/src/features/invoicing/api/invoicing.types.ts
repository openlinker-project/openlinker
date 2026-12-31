/**
 * Invoicing transport types (#757, redesign #1240)
 *
 * Hand-mirrored from the #1119 backend DTOs (FE-001 contract strategy). Closed
 * `as const` enum arrays for the well-known vocabularies; the `documentType`
 * POST field stays an open `string` at the boundary (open-world pass-through,
 * plan §1.7).
 *
 * Verified against `invoicing.controller.ts` `toDto`: the response DTO OMITS
 * `errorMessage` and `idempotencyKey` (PII / dedup-internal). The W1 #1214 DTO
 * adds the PII-free `failureMode` / `failureCode` / `failureReason` triplet and
 * the `issuing` status.
 *
 * @module apps/web/src/features/invoicing/api
 */

import type { OrderSummary } from '../../../shared/types/order-summary.types';

/** Backend invoice lifecycle statuses (no FE-derived `not-issued` — that is the
 *  absence of a row, modelled as `null` from the query). `issuing` (W1 #1214)
 *  is a live-lease in-flight state: an attempt holds the row and no second
 *  attempt can start until it clears or releases — the FE renders it as a
 *  locked state with NO action. */
export const InvoiceStatusValues = ['pending', 'issuing', 'issued', 'failed'] as const;
export type InvoiceStatus = (typeof InvoiceStatusValues)[number];

/** Failure mode discriminator (W1 #1214), present only when `status === 'failed'`.
 *  Drives the fiscal-safety split:
 *   - `rejected` — the provider rejected the request and NOTHING was issued, so
 *     a Retry is safe once the cause is fixed.
 *   - `in-doubt` — the request timed out / was interrupted, so a document may
 *     already exist on the provider. A blind Retry risks a DUPLICATE — the FE
 *     offers "check provider / mark resolved", never a one-click Retry.
 *  Retry is gated on `failureMode === 'rejected'` only; an absent/unknown mode
 *  is treated as in-doubt (fiscal-safe default). */
export const FailureModeValues = ['rejected', 'in-doubt'] as const;
export type FailureMode = (typeof FailureModeValues)[number];

/** PII-free failure-code enum (W1 #1214). Maps to localized operator copy; the
 *  raw provider message is never carried (the DTO omits `errorMessage`). */
export const FailureCodeValues = [
  'buyer-tax-id-invalid',
  'invalid-currency',
  // A missing per-connection sale classification (goods vs. services) — a
  // one-field config gap, not an order-data problem (#3031).
  'sale-classification-required',
  // The adapter refused before contacting the provider because the
  // connection is missing a setting (#3772). `failureReason` is the adapter's
  // own sentence naming that setting.
  'connection-setup-incomplete',
  // The document rests on a reading of the law OpenLinker is not sure of; the
  // operator decides by re-issuing with the returned `warningCode` acknowledged.
  'acknowledgement-required',
  // The provider WAS contacted and refused a value from the connection's own
  // settings (e.g. a seller tax number it does not have registered).
  // `failureReason` is the adapter's own sentence naming that setting.
  'connection-setting-rejected',
  'provider-rejected',
  'transport-timeout',
  // In doubt, but the provider DID answer - with something that does not
  // settle whether a document exists. Never a timeout.
  'provider-answer-inconclusive',
  'provider-error',
] as const;
export type FailureCode = (typeof FailureCodeValues)[number];

/** Regulatory (KSeF) clearance statuses. `not-applicable` is the verified
 *  default sentinel — the panel's badge gate keys on `!== 'not-applicable'`.
 *  Terminal success is `accepted` (KSeF maps 200 → accepted); `cleared` is
 *  reserved for split-clearance regimes and no current provider emits it, so
 *  the FE never renders a `cleared` success label.
 *
 *  `pending-submission` (#1585) is the degraded-mode offline window: a document
 *  ISSUED with legal effect but NOT yet transmitted to the authority (the
 *  authority was unreachable at issuance). Non-terminal — a background sweep
 *  resubmits it. The FE renders it in the amber `warning` family with a pulsing
 *  "in motion, no action owed" dot; it must NEVER read as a submitted/cleared
 *  success (nothing was sent yet). */
export const RegulatoryStatusValues = [
  'not-applicable',
  'pending-submission',
  'submitted',
  'cleared',
  'accepted',
  'rejected',
] as const;
export type RegulatoryStatus = (typeof RegulatoryStatusValues)[number];

/** Well-known document types. The POST field type stays `string` (open-world);
 *  this list drives only the override dropdown's known options. */
export const DocumentTypeValues = [
  'invoice',
  'receipt',
  'credit-note',
  'corrected',
  'proforma',
  'prepayment',
] as const;
export type DocumentType = (typeof DocumentTypeValues)[number];

/**
 * Exact field set of `InvoiceRecordResponseDto`. Dates are ISO strings;
 * nullables `| null`. NO `errorMessage`, NO `idempotencyKey`.
 *
 * `failureMode` / `failureCode` / `failureReason` (W1 #1214) are non-null only
 * on a `failed` row. `failureReason` is a PII-free sanitized string (e.g. a
 * correlation id), safe to render verbatim.
 */
export interface InvoiceRecord {
  id: string;
  connectionId: string;
  orderId: string;
  providerType: string;
  documentType: string;
  status: InvoiceStatus;
  providerInvoiceId: string | null;
  providerInvoiceNumber: string | null;
  /** Whether the goods left the warehouse in the provider's own books (#3365); null = the provider has no warehouse. */
  /** Whether the issued document can be printed (the provider renders it, clearance accepted). Order-scoped read only. */
  printable?: boolean;
  /** A public link to print from when the provider cannot render the document. Order-scoped read only. */
  verificationUrl?: string | null;
  warehouseReleaseOutcome?: 'released' | 'not-released' | 'not-applicable' | null;
  /** The release document (Subiekt: the WZ); only with `released`. */
  warehouseReleaseNumber?: string | null;
  regulatoryStatus: RegulatoryStatus;
  clearanceReference: string | null;
  /** Operator-facing clearance diagnostic (e.g. the authority rejection reason);
   *  non-null typically only on a `rejected` document (#1582). Optional so
   *  pre-existing fixtures/records without it stay assignable; the API always
   *  returns the key (string|null). */
  clearanceDetail?: string | null;
  pdfUrl: string | null;
  failureMode: FailureMode | null;
  failureCode: FailureCode | null;
  failureReason: string | null;
  issuedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Buyer tax id as it stood when this document was ISSUED (#3188) — THREE
   * states, the same shape the order detail renders: the key is ABSENT when
   * nothing was asserted, `null` when the source asserted the buyer has none,
   * and a string when the document carries one. Never collapse the two
   * absences: they decide different fiscal documents.
   *
   * Frozen server-side at issue, not joined from the order, so it cannot drift
   * away from the document after a re-ingestion. `undefined` on every invoice
   * issued before the column existed.
   */
  buyerTaxId?: string | null;
  /**
   * Batched order-identity projection (#1995). Only populated by `GET
   * /invoices` (the list endpoint) — single-invoice reads carry `null` (not
   * fetched there).
   */
  orderSummary: OrderSummary | null;
  /**
   * OTHER invoicing connections that also hold a record for this order (#2047).
   * Populated only by the connection-agnostic `GET /orders/:orderId/invoice`,
   * and only when non-empty — so its mere presence means one sale carries
   * documents on more than one provider. The panel renders a single latest
   * record, so without this it would silently hide a pre-existing duplicate.
   */
  otherInvoicingConnectionIds?: string[];
}

/** `POST /invoices` request body. No `idempotencyKey` in v1 (the controller
 *  owns failed-row dedup — plan §1.1/§7). `buyerTaxId` typed but not surfaced
 *  in the v1 UI. */
/**
 * What an operator may state about ONE sale when issuing by hand (DEF-20).
 * Neutral vocabulary mirroring the API's `InvoiceAnnotationsDto`; the
 * provider maps each field to its regime. Every field overrides the
 * connection's default for this sale only.
 */
export interface IssueInvoiceAnnotationsInput {
  cashAccounting?: boolean;
  selfBilling?: boolean;
  /** Split payment applies. OpenLinker never sets this on its own. */
  splitPayment?: boolean;
  triangulation?: boolean;
  marginScheme?: boolean;
  marginKind?: 'travel-services' | 'used-goods' | 'works-of-art' | 'collectors-items';
  exemptionBasis?: { kind: 'statute' | 'directive' | 'other'; text: string };
}

export interface IssueInvoiceAdditionalPartyInput {
  /** The provider's role code (KSeF: TRolaPodmiotu3, e.g. 8 or 10). */
  role: string;
  name: string;
  taxId?: { scheme: string; value: string };
  address?: {
    line1: string;
    line2?: string;
    city: string;
    postalCode: string;
    countryIso2: string;
  };
}

export interface IssueInvoiceLineClassificationInput {
  orderLineId: string;
  gtuCode?: string;
  procedureCode?: string;
}

/** The per-issue options a provider plugin collects (DEF-20). */
export interface IssueInvoiceOptions {
  annotations?: IssueInvoiceAnnotationsInput;
  additionalParties?: IssueInvoiceAdditionalPartyInput[];
  lineClassifications?: IssueInvoiceLineClassificationInput[];
}

export interface IssueInvoiceInput extends IssueInvoiceOptions {
  connectionId: string;
  orderId: string;
  documentType?: string;
  buyerTaxId?: { scheme: string; value: string };
  /** Warning codes the operator has read and chosen to proceed past. */
  acknowledgeWarnings?: string[];
}

/**
 * `GET /invoices` query filters (#758 list page, #1202 tax-id). `taxId` is the
 * neutral with/without-buyer-tax-id presence filter (W5 #1202), served by the
 * denormalized `hasBuyerTaxId` column — a presence concept, not "nip".
 * `issuedFrom` / `issuedTo` are ISO 8601 instant strings (the page widens the
 * date-only URL params to UTC bounds before querying).
 */
export interface InvoiceFilters {
  status?: InvoiceStatus;
  connectionId?: string;
  regulatoryStatus?: RegulatoryStatus;
  taxId?: 'with' | 'without';
  issuedFrom?: string;
  issuedTo?: string;
}

/** `GET /invoices` pagination params (#758). `limit` 1–100 (default 20 on the
 *  backend), `offset` ≥ 0. */
export interface InvoicePagination {
  limit?: number;
  offset?: number;
}

/** `GET /invoices` response envelope (#758). Mirrors `PaginatedWebhookDeliveries`. */
export interface PaginatedInvoices {
  items: InvoiceRecord[];
  total: number;
  limit: number;
  offset: number;
}

/** `POST /invoices/retry` request body (W6 #1245). Only `failed + rejected`
 *  records are retried server-side; every other state is skipped per-id. */
export interface RetryInvoicesInput {
  invoiceIds: string[];
}

/** Per-id outcome of a batch retry (W6 #1245). */
export const RetryOutcomeValues = ['retried', 'skipped'] as const;
export type RetryOutcome = (typeof RetryOutcomeValues)[number];

/** One row of the batch-retry result. `reason` is a neutral, PII-free string
 *  present only on `skipped`. */
export interface RetryInvoiceResult {
  id: string;
  outcome: RetryOutcome;
  reason?: string;
}

/** `POST /invoices/retry` response (W6 #1245): aggregate counts + per-id
 *  outcomes. */
export interface RetryInvoicesResult {
  retried: number;
  skipped: number;
  results: RetryInvoiceResult[];
}

/** Neutral document-language choice for `POST /invoices/:invoiceId/send-email` (#1353). */
export const InvoiceEmailLocaleValues = ['pl', 'en'] as const;
export type InvoiceEmailLocale = (typeof InvoiceEmailLocaleValues)[number];

/** `POST /invoices/:invoiceId/send-email` request body (#1353). All optional —
 *  a bare `{}` delivers to the buyer's provider-stored email in the provider's
 *  default language. */
export interface SendInvoiceEmailInput {
  locale?: InvoiceEmailLocale;
  sendCopy?: boolean;
  /** Edited address (#3550). Absent means the order's own buyer address. */
  recipient?: string;
}

/** `POST /invoices/:invoiceId/send-email` response (#1353). */
export interface SendInvoiceEmailResult {
  delivered: boolean;
  recipient: string | null;
  /** Who delivered it (#3550): the provider itself or OpenLinker's mailer. */
  sentVia?: 'provider' | 'openlinker';
}

/** `POST /invoices/bulk-issue` request body (#1355). Fans out over the single
 *  issue primitive per order id on one invoicing connection; idempotent per
 *  (connection, order) server-side. At most 100 order ids per request. */
export interface BulkIssueInvoicesInput {
  connectionId: string;
  orderIds: string[];
}

/** Per-order-id outcome of a bulk issue (#1355). */
export const BulkIssueOutcomeValues = ['issued', 'skipped', 'failed'] as const;
export type BulkIssueOutcome = (typeof BulkIssueOutcomeValues)[number];

/** One row of the bulk-issue result. `invoiceId` is present only on `issued`;
 *  `reason` is a neutral, PII-free string present on `skipped` / `failed`. */
export interface BulkIssueInvoiceResult {
  orderId: string;
  outcome: BulkIssueOutcome;
  invoiceId?: string;
  reason?: string;
}

/** `POST /invoices/bulk-issue` response (#1355): aggregate counts + per-id
 *  outcomes. */
export interface BulkIssueInvoicesResult {
  issued: number;
  skipped: number;
  failed: number;
  /** How many orders the request named (#1594, DEF-21); absent on an older API. */
  total?: number;
  results: BulkIssueInvoiceResult[];
}

/** One corrected line for `POST /invoices/:invoiceId/correct` (#1241). */
export interface CorrectionLineInput {
  originalLineNumber: number;
  newQuantity?: number;
  newUnitPriceGross?: number;
}

/** Optional buyer-identity override on a correction (#1582) - the fix path for a
 *  wrong buyer NIP/identity on the original. Neutral shape; absent ⇒ the original
 *  document's buyer is reused. */
export interface CorrectionBuyerOverrideInput {
  name: string;
  taxId?: { scheme: string; value: string };
  address: {
    line1: string;
    line2?: string | null;
    city: string;
    postalCode: string;
    countryIso2: string;
  };
  type: 'company' | 'private';
  isPublicSectorEntity?: boolean;
  isTaxGroupMember?: boolean;
}

/** `POST /invoices/:invoiceId/correct` request body (#1241, #1582). Mirrors
 *  `IssueCorrectionCommand` minus the server-resolved fields. `reason` is
 *  REQUIRED and non-empty (art. 106j ust. 2 pkt 5 / FA(3) XSD minLength=1). */
export interface IssueCorrectionInput {
  /** Recommended, never forced (DEF-32): absent means the operator chose to give none. */
  reason?: string;
  lines: CorrectionLineInput[];
  idempotencyKey?: string;
  buyerOverride?: CorrectionBuyerOverrideInput;
  /** Warning codes the operator has read and chosen to proceed past. */
  acknowledgeWarnings?: string[];
}

/**
 * One line of the issued-document content snapshot (#2076).
 *
 * Mirrors the API's `LineDto`. **Positionally significant**: index `i` here is
 * the same line as `issuedLineSnapshot.lines[i]` server-side, which is what
 * `CorrectionLineInput.originalLineNumber` (1-based) addresses. Both are built
 * from the same array in the same `InvoiceService` call — see the plan for
 * #2076 for the two call sites that guarantee it.
 *
 * Note `unitNet` is NET while a correction's `newUnitPriceGross` is GROSS —
 * never show one beside an input labelled the other.
 */
export interface IssuedDocumentLine {
  name: string;
  quantity: number;
  /** NET unit price. Not the unit a correction asks for — see the type doc. */
  unitNet: number;
  /** Neutral tax-rate string code (e.g. `23`, `zw`). */
  taxRate: string;
  net: number;
  tax: number;
  /** GROSS line total (quantity × unit gross). */
  gross: number;
}

/**
 * `GET /invoices/:invoiceId/content` response (#2076 consumes the lines).
 *
 * Only the fields this feature reads are typed; the endpoint also returns
 * seller / buyer / VAT breakdown / totals / payment, which no current consumer
 * needs. Widen deliberately rather than by reflex.
 */
export interface IssuedDocumentContent {
  lines: IssuedDocumentLine[];
  /**
   * True when a correction will index exactly these `lines` (#2076).
   *
   * `documentContent` and `issuedLineSnapshot` are separate server-side columns
   * from separate migrations, so an invoice issued between those deploys has
   * content but no snapshot — and a correction then rebuilds the original
   * document from the order's CURRENT state, a different array. A picker MUST
   * treat these lines as non-authoritative when this is false.
   */
  linesIndexedByCorrection: boolean;
}

// ── Marketplace document upload (#3549) ──────────────────────────────────

/**
 * Mirrors `InvoiceMarketplaceUploadStatusValues` in core. The browser cannot
 * import `@openlinker/core` (#591); an unrecognised value renders as a neutral
 * unknown rather than being assumed to be one of these.
 */
export type InvoiceMarketplaceUploadStatus =
  | 'pending'
  | 'uploaded'
  | 'failed'
  | 'unsupported'
  | 'no-file'
  | 'emailing'
  | 'emailed'
  | 'email-failed'
  | 'email-not-sent';

export type InvoiceMarketplaceUploadFailureCode =
  | 'rejected'
  | 'transient'
  | 'adapter-unresolved'
  | 'order-unmapped';

export interface InvoiceMarketplaceUploadEntry {
  targetConnectionId: string;
  status: InvoiceMarketplaceUploadStatus;
  lastFailureCode: InvoiceMarketplaceUploadFailureCode | null;
  attempts: number;
  uploadedAt: string | null;
}

export interface InvoiceMarketplaceUploadState {
  invoiceId: string;
  uploads: InvoiceMarketplaceUploadEntry[];
}
