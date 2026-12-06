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
import type { CreateSalesDocumentRuleInput, SalesDocumentRule } from './sales-document-rules.types';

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
  /** Ids of ACTIVE rules this one can match the same order with; empty for a draft. */
  overlapsWith: string[];
}

/** PATCH /sales-documents/rules/:id - every field optional, the rule keeps its id. */
export type UpdateSalesDocumentRuleInput = Partial<CreateSalesDocumentRuleInput> & {
  status?: SalesDocumentRuleStatus;
};

/** The 409 body of POST /sales-documents/rules/:id/enable when active rules collide. */
export interface SalesDocumentRuleEnableConflict {
  collidingRuleIds: string[];
}

/** POST /sales-documents/rules/preview - how many waiting orders a save would re-evaluate. */
export type PreviewSalesDocumentRuleInput = UpdateSalesDocumentRuleInput & {
  /** Set when previewing an edit; absent for a new rule. */
  ruleId?: string;
};

export interface SalesDocumentRulePreviewSample {
  orderId: string;
  orderNumber: string | null;
  placedAt: string;
  totalGross: string;
  currency: string;
  sourceConnectionId: string | null;
}

export interface SalesDocumentRulePreview {
  /** Waiting orders of the last 30 days the save would re-evaluate. */
  count: number;
  /** `count` stopped at the server's cap; show it as "more than". */
  capped: boolean;
  /** Up to five of them. */
  sample: SalesDocumentRulePreviewSample[];
}

/* ── Routing trace (S2, read through S4) ─────────────────────────── */

export type SalesDocumentTraceTri = 'yes' | 'no' | 'unknown';

export const SALES_DOCUMENT_TRACE_TIER_VALUES = [
  'country-rule',
  'country-default',
  'rest-of-world-rule',
  'rest-of-world-default',
  'unresolved',
] as const;
export type SalesDocumentTraceTier = (typeof SALES_DOCUMENT_TRACE_TIER_VALUES)[number];

export interface SalesDocumentTraceCondition {
  /** Index into the rule's `conditions`. */
  index: number;
  result: SalesDocumentTraceTri;
}

export interface SalesDocumentTraceRule {
  ruleId: string;
  status: SalesDocumentRuleStatus;
  /** False when the order was placed outside the rule's dates. */
  inForce: boolean;
  conditions: SalesDocumentTraceCondition[];
}

export type SalesDocumentDecision =
  | { kind: 'route'; documentKind: ConcreteDocumentKind; connectionId: string }
  | { kind: 'aggregate'; documentKind: ConcreteDocumentKind; connectionId: string }
  | { kind: 'unresolved'; reason: string };

export interface SalesDocumentRoutingTrace {
  decision: SalesDocumentDecision;
  tier: SalesDocumentTraceTier;
  /** The country had settings of its own, so the rest-of-the-world settings were never read. */
  restOfWorldSkipped: boolean;
  rules: SalesDocumentTraceRule[];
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
  waiting: number;
  issued: number;
  outcomes: SalesDocumentOrderCheckOutcome[];
}

export interface SalesDocumentOrderCheckPage {
  items: SalesDocumentOrderCheckItem[];
  summary: SalesDocumentOrderCheckSummary;
  nextCursor: string | null;
}

/* ── Connection issue mode ───────────────────────────────────────── */

/** When a connection issues: a property of the connection, never of a rule. */
export type SalesDocumentIssueMode = 'auto' | 'manual' | 'batch';
