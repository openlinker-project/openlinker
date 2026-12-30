/**
 * Sales documents per channel - API types (#4437)
 *
 * The wire shapes the per-channel screens read and write. They match the DTOs of the epic's backend
 * slices and change with them, field for field:
 *
 *   - S2 (#4487) - the new rule conditions and the routing trace;
 *   - S3 (#4488) - rule status, PATCH, enable / disable, the re-evaluation preview;
 *   - S4 (#4489) - the order check list and the trace on an order.
 *
 * Kept apart from `sales-document-rules.types.ts` on purpose: that file's condition-field list is
 * pinned to core by `scripts/check-sales-document-condition-field-mirror.mjs`, so the new fields
 * join it there only when S2 ships them in core.
 *
 * @module apps/web/src/features/sales-documents/api
 */
import type { PaymentMethod } from '../../orders';
import type { ConcreteDocumentKind } from './sales-documents.types';
import type {
  CheckSalesDocumentRuleOverlapInput,
  CreateSalesDocumentRuleInput,
  SalesDocumentConditionField,
  SalesDocumentCountryDefaultMode,
  SalesDocumentRule,
} from './sales-document-rules.types';

/* ── Conditions (S2) ─────────────────────────────────────────────── */

/** `notIn` reads "every channel except these"; an order with no real source matches neither. */
export const SALES_DOCUMENT_SOURCE_CONNECTION_OP_VALUES = ['in', 'notIn'] as const;
export type SalesDocumentSourceConnectionOp = (typeof SALES_DOCUMENT_SOURCE_CONNECTION_OP_VALUES)[number];

export interface SalesDocumentSourceConnectionCondition {
  field: 'sourceConnection';
  op: SalesDocumentSourceConnectionOp;
  /** Connection ids. */
  values: string[];
}

export interface SalesDocumentPaymentMethodCondition {
  field: 'paymentMethod';
  op: 'in';
  values: PaymentMethod[];
}

export interface SalesDocumentBuyerWantsInvoiceCondition {
  field: 'buyerWantsInvoice';
  op: 'eq';
  value: boolean;
}

export interface SalesDocumentOrderCurrencyCondition {
  field: 'orderCurrency';
  op: 'eq';
  /** ISO 4217. */
  value: string;
}

export type SalesDocumentChannelCondition =
  | SalesDocumentSourceConnectionCondition
  | SalesDocumentPaymentMethodCondition
  | SalesDocumentBuyerWantsInvoiceCondition
  | SalesDocumentOrderCurrencyCondition;

/* ── Rule lifecycle (S3) ─────────────────────────────────────────── */

export const SALES_DOCUMENT_RULE_STATUS_VALUES = ['draft', 'active'] as const;
export type SalesDocumentRuleStatus = (typeof SALES_DOCUMENT_RULE_STATUS_VALUES)[number];

/** A rule as the per-channel screens read it: the S3 response adds status and overlaps. */
export interface SalesDocumentChannelRule extends SalesDocumentRule {
  status: SalesDocumentRuleStatus;
  /** Ids of ACTIVE rules this one can match the same order with; for a draft, the ones enabling it would collide with. */
  overlapsWith: string[];
}

/** PATCH /sales-documents/rules/:id - every field optional, the rule keeps its id and its country. */
export type UpdateSalesDocumentRuleInput = Partial<Omit<CreateSalesDocumentRuleInput, 'country' | 'provenance'>>;

/** The machine code of the 409 a write answers when an active result would collide (#4488). */
export const SALES_DOCUMENT_RULE_OVERLAP_CODE = 'SALES_DOCUMENT_RULE_OVERLAP';

/**
 * The 409 body of enable, PATCH or create when the result would collide with active rules:
 * the coded error envelope plus `overlapsWith`, a list the flat `params` cannot carry.
 */
export interface SalesDocumentRuleOverlapConflict {
  code: typeof SALES_DOCUMENT_RULE_OVERLAP_CODE;
  message: string;
  overlapsWith: string[];
}

/** POST /sales-documents/rules/preview - the overlap-check body plus who would issue. */
export type PreviewSalesDocumentRuleInput = CheckSalesDocumentRuleOverlapInput & {
  documentKind: ConcreteDocumentKind;
  connectionId: string;
};

export interface SalesDocumentRulePreview {
  /** Orders of the last 30 days still waiting for a document the draft would route; a lower bound when capped. */
  count: number;
  /** `count` stopped at the server's cap; show it as "N+". */
  capped: boolean;
  /** Up to five order ids, oldest first. */
  sample: string[];
}

/* ── Routing trace (S2, read through S4) ─────────────────────────── */

export type SalesDocumentTraceTri = 'yes' | 'no' | 'unknown';

/**
 * The ladder step that produced the decision (core `SalesDocumentTraceTierValues`): `rule` - a rule
 * of the order's own country matched; `default` - the country default decided; `account` - the choice
 * made for the selling account decided; `world` - the country
 * has no settings, Rest of world decided (by rule or default, `decision.ruleId` tells which);
 * `held-two` - two or more rules matched; `held-none` - held for any other reason.
 */
export const SALES_DOCUMENT_TRACE_TIER_VALUES = ['rule', 'default', 'account', 'world', 'held-two', 'held-none'] as const;
export type SalesDocumentTraceTier = (typeof SALES_DOCUMENT_TRACE_TIER_VALUES)[number];

/** Why an amount condition read the way it did, when it is not the plain comparison. */
export type SalesDocumentTraceConditionNote = 'currency-mismatch' | 'net-priced';

export interface SalesDocumentTraceCondition {
  /** Index into the rule's `conditions`. */
  index: number;
  field: SalesDocumentConditionField;
  result: SalesDocumentTraceTri;
  note?: SalesDocumentTraceConditionNote;
}

export interface SalesDocumentTraceRule {
  ruleId: string;
  scope: 'country' | 'rest-of-world';
  /** False when the order was placed outside the rule's dates. */
  inForce: boolean;
  /** In force and every condition read `yes`. */
  matched: boolean;
  conditions: SalesDocumentTraceCondition[];
  /** Not sent yet; reserved for the draft/active lifecycle (S3). */
  status?: SalesDocumentRuleStatus;
}

export type SalesDocumentDecision =
  | { kind: 'route'; documentKind: ConcreteDocumentKind; connectionId: string; ruleId?: string }
  | { kind: 'aggregate'; documentKind: ConcreteDocumentKind; connectionId: string }
  | { kind: 'unresolved'; reason: string };

export interface SalesDocumentRoutingTrace {
  decision: SalesDocumentDecision;
  tier: SalesDocumentTraceTier;
  /** The country had settings of its own, so the rest-of-the-world settings were never read. */
  restOfWorldSkipped: boolean;
  rules: SalesDocumentTraceRule[];
}

/* ── Rule-set preview (#4507) ───────────────────────────────────── */

/** One candidate rule of POST /sales-documents/rules/preview-set; nothing is saved. */
export interface SalesDocumentCandidateRule {
  conditions: CreateSalesDocumentRuleInput['conditions'];
  documentKind: ConcreteDocumentKind;
  connectionId: string;
}

export interface SalesDocumentCandidateLastRow {
  mode: SalesDocumentCountryDefaultMode;
  documentKind?: ConcreteDocumentKind | null;
  connectionId?: string | null;
}

/** The waiting orders of the window against the active rules plus `rules` and, if set, `lastRow`. */
export interface PreviewSalesDocumentRuleSetInput {
  country: string;
  rules: SalesDocumentCandidateRule[];
  lastRow?: SalesDocumentCandidateLastRow | null;
}

export interface SalesDocumentRuleSetPreviewOutcome {
  outcome: 'document' | 'held';
  documentKind: ConcreteDocumentKind | null;
  /** The unresolved reason of a held bucket, e.g. `country-set-to-hold`. */
  reason: string | null;
  count: number;
  /** Up to five order ids. */
  sample: string[];
}

export interface SalesDocumentRuleSetPreview {
  total: number;
  capped: boolean;
  outcomes: SalesDocumentRuleSetPreviewOutcome[];
}

/* ── Order check (S4) ────────────────────────────────────────────── */

export const SALES_DOCUMENT_ORDER_CHECK_TAB_VALUES = ['waiting', 'issued', 'all'] as const;
export type SalesDocumentOrderCheckTab = (typeof SALES_DOCUMENT_ORDER_CHECK_TAB_VALUES)[number];

export type SalesDocumentFactFilter = 'yes' | 'no' | 'unknown';

/** GET /sales-documents/order-check query; every filter is optional and lives in the URL. */
export interface SalesDocumentOrderCheckParams {
  country?: string;
  connectionId?: string;
  tab?: SalesDocumentOrderCheckTab;
  q?: string;
  tax?: SalesDocumentFactFilter;
  wants?: SalesDocumentFactFilter;
  /** Decimal string, gross. */
  amountFrom?: string;
  amountBelow?: string;
  currency?: string;
  payment?: PaymentMethod;
  /** Only orders with no real source (manual or system). */
  sourceUnknown?: boolean;
  cursor?: string;
}

/** What routing read from the order; an absent fact is unknown, never false. */
export interface SalesDocumentOrderFacts {
  country: string | null;
  sourceConnectionId: string | null;
  buyerHasTaxId?: boolean;
  buyerWantsInvoice?: boolean;
  totalGross: string;
  currency: string;
  paymentMethod: PaymentMethod | null;
  placedAt: string;
}

export interface SalesDocumentIssuedRef {
  number: string | null;
  kind: ConcreteDocumentKind;
  connectionId: string;
}

export interface SalesDocumentOrderCheckItem {
  orderId: string;
  orderNumber: string | null;
  buyer: string | null;
  facts: SalesDocumentOrderFacts;
  trace: SalesDocumentRoutingTrace;
  /** Null while no document exists yet. */
  issued: SalesDocumentIssuedRef | null;
}

/** One bucket of the waiting orders' outcome bar. */
export interface SalesDocumentOrderCheckOutcome {
  decision: SalesDocumentDecision;
  count: number;
}

export interface SalesDocumentOrderCheckSummary {
  /** Over the filters with the tab ignored. */
  waiting: number;
  issued: number;
  /** What WAITING orders get, biggest first; one bucket per reason for held orders. */
  outcomes: SalesDocumentOrderCheckOutcome[];
  /** `outcomes` covers only the newest waiting orders up to the server cap. */
  outcomesCapped: boolean;
}

export interface SalesDocumentOrderCheckPage {
  items: SalesDocumentOrderCheckItem[];
  summary: SalesDocumentOrderCheckSummary;
  nextCursor: string | null;
  /** The check covers orders placed in this many last days. */
  windowDays: number;
  /** ISO-8601 lower bound of that window. */
  since: string;
}

/* ── Connection issue mode ───────────────────────────────────────── */

/** When a connection issues: a property of the connection, never of a rule. */
export type SalesDocumentIssueMode = 'auto' | 'manual' | 'batch';

/* ── Issue modes (read roles) ────────────────────────────────────── */

/** One kind on one connection: when it is issued, and the daily batch time when the batch is daily. */
export interface SalesDocumentKindIssueModeView {
  /** The resolved trigger model, e.g. `auto-on-paid`, `manual`, `batched`. */
  triggerModel: string;
  dailyBatchTime: string | null;
}

/**
 * GET /sales-documents/settings/issue-modes - what a read role cannot read from the connection
 * config, which the API redacts for it.
 */
export interface SalesDocumentConnectionIssueModes {
  connectionId: string;
  /** The declared kind (`invoice`, `fiscal-receipt`, `both`); `null` = none. */
  documentKind: string | null;
  invoice: SalesDocumentKindIssueModeView;
  'fiscal-receipt': SalesDocumentKindIssueModeView;
}

export interface SalesDocumentIssueModesResponse {
  connections: SalesDocumentConnectionIssueModes[];
}
