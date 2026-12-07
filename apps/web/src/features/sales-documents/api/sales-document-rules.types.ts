/**
 * Sales-Document Rules - view types (#2170)
 *
 * FE-local mirror of the backend rule-engine DTOs, matching the
 * `apps/web` never-imports-`@openlinker/core/*` contract strategy already
 * used by `sales-documents.types.ts` (#2159). `SalesDocumentConditionField` /
 * `SalesDocumentThresholdComparisonOp` mirror
 * `SalesDocumentConditionFieldValues` / `SalesDocumentThresholdComparisonOpValues`
 * (`@openlinker/core/sales-documents`) by re-declaration, not by import. The
 * field vocabulary is held to core by
 * `scripts/check-sales-document-condition-field-mirror.mjs`;
 * the operator vocabulary has no such guard yet.
 *
 * @module apps/web/src/features/sales-documents/api
 */
import type { PaymentMethod } from '../../orders';
import type { SalesDocumentRoutingTrace } from './sales-document-channel.types';
import type { ConcreteDocumentKind, SalesDocumentKind } from './sales-documents.types';

/** The `★ Rest of world` pseudo-country literal (mirrors `SALES_DOCUMENT_REST_OF_WORLD_COUNTRY`). */
export const SALES_DOCUMENT_REST_OF_WORLD_COUNTRY = '*';

export const SALES_DOCUMENT_CONDITION_FIELD_VALUES = [
  'buyerHasTaxId',
  'orderCountry',
  'orderTotalGross',
  'sourceConnection',
  'paymentMethod',
  'buyerWantsInvoice',
  'orderCurrency',
] as const;
export type SalesDocumentConditionField = (typeof SALES_DOCUMENT_CONDITION_FIELD_VALUES)[number];

export const SALES_DOCUMENT_THRESHOLD_COMPARISON_OP_VALUES = ['gte', 'lt'] as const;
export type SalesDocumentThresholdComparisonOp =
  (typeof SALES_DOCUMENT_THRESHOLD_COMPARISON_OP_VALUES)[number];

/** Mirrors the backend's `SalesDocumentConditionDto` wire shape. */
export interface SalesDocumentConditionInput {
  field: SalesDocumentConditionField;
  op: 'eq' | SalesDocumentThresholdComparisonOp | 'in' | 'notIn';
  boolValue?: boolean;
  stringValue?: string;
  /** The set on a `sourceConnection` / `paymentMethod` condition (#4437). */
  values?: string[];
  /**
   * Decimal string (`'450.00'`) on an `orderTotalGross` condition (#3189).
   * Never a number: it round-trips through jsonb and is shown back verbatim.
   */
  amount?: string;
  /** ISO 4217 on an `orderTotalGross` condition. Compared, never converted. */
  currency?: string;
}

export interface SalesDocumentRule {
  id: string;
  country: string;
  conditions: SalesDocumentConditionInput[];
  /** A saved rule always routes to ONE concrete kind - never the `'both'` config sentinel. */
  documentKind: ConcreteDocumentKind;
  connectionId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  provenance: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSalesDocumentRuleInput {
  country: string;
  conditions: SalesDocumentConditionInput[];
  documentKind: ConcreteDocumentKind;
  connectionId: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  provenance?: string | null;
  /** `draft` never routes; absent keeps the server default (active) (#4488). */
  status?: 'draft' | 'active';
}

/**
 * A country's last row (#4507): what an order no rule takes gets. `document` routes to the kind and
 * connection, `inherit` falls through to Rest of world, `hold` holds the order on purpose. Rest of
 * world cannot inherit.
 */
export const SALES_DOCUMENT_COUNTRY_DEFAULT_MODE_VALUES = ['document', 'inherit', 'hold'] as const;
export type SalesDocumentCountryDefaultMode = (typeof SALES_DOCUMENT_COUNTRY_DEFAULT_MODE_VALUES)[number];

export interface SalesDocumentCountryDefault {
  id: string;
  country: string;
  mode: SalesDocumentCountryDefaultMode;
  /** Set when `mode === 'document'`; one concrete kind, never `'both'`. */
  documentKind: ConcreteDocumentKind | null;
  connectionId: string | null;
}

/** PUT body; a missing `mode` is `document`, which needs a kind and a connection. */
export interface UpsertSalesDocumentCountryDefaultInput {
  country: string;
  mode?: SalesDocumentCountryDefaultMode;
  documentKind?: ConcreteDocumentKind;
  connectionId?: string;
}

export interface SalesDocumentThreshold {
  ref: string;
  amount: number;
  currency: string;
  comparisonOp: SalesDocumentThresholdComparisonOp;
  versionEffectiveFrom: string;
  versionEffectiveTo: string | null;
}

/**
 * Mirrors the backend `SalesDocumentCountrySummaryResponseDto` (#2186): one
 * row per country carrying ANY rule, country default, or no-document
 * acknowledgment. A country missing one side is never dropped - `ruleCount`
 * defaults to `0`, the two default fields default to `null`.
 */
export interface SalesDocumentCountrySummary {
  country: string;
  ruleCount: number;
  invoiceDefaultConnectionId: string | null;
  receiptDefaultConnectionId: string | null;
  acknowledgedNoDocumentAt: string | null;
}

/**
 * Mirrors the backend `SalesDocumentCountryAcknowledgmentResponseDto` (#2186):
 * the "no sales document, by design" acknowledgment for one country.
 */
export interface SalesDocumentCountryAcknowledgment {
  country: string;
  acknowledgedAt: string;
}

export interface SalesDocumentTemplateRuleSummary {
  slot: string;
  label: string;
  documentKind: SalesDocumentKind;
  requiredCapability: 'Invoicing' | 'Fiscalization';
  effectiveFrom: string;
  effectiveTo: string | null;
  /** Whether this rule's conditions reference `buyerHasTaxId` - see the backend controller's own doc comment. */
  usesBuyerHasTaxId: boolean;
}

export interface SalesDocumentStarterTemplate {
  country: string;
  sourceLabel: string;
  sourceUrl: string;
  disclaimer: string;
  rules: SalesDocumentTemplateRuleSummary[];
}

export interface AdoptSalesDocumentTemplateInput {
  selections: { slot: string; connectionId: string }[];
}

/**
 * Overlap-check result (#3190). Three outcomes, never two: `undecided` is
 * surfaced rather than folded into `disjoint`, because silence reads as "no
 * conflict" and that is the false reassurance the check exists to remove.
 */
export interface SalesDocumentRuleOverlapVerdict {
  readonly overlapping: readonly {
    readonly ruleId: string;
    readonly connectionId: string;
    readonly documentKind: string;
  }[];
  readonly disjoint: readonly { readonly ruleId: string; readonly reason: string }[];
  readonly undecided: readonly { readonly ruleId: string; readonly reason: string }[];
}

export interface CheckSalesDocumentRuleOverlapInput {
  readonly country: string;
  readonly conditions: SalesDocumentConditionInput[];
  readonly effectiveFrom: string;
  readonly effectiveTo?: string | null;
  readonly excludeRuleId?: string;
}

/**
 * Sample-order input for a dry run (#3191) - mirrors the backend
 * `SalesDocumentOrderFacts` projection. `buyerHasTaxId` absent means
 * "unknown", never a defaulted `false` - the same rule the rest of this
 * concern already follows for that field.
 */
export interface SalesDocumentDryRunSampleOrderInput {
  country: string;
  totalGross: number;
  currency: string;
  taxTreatment?: 'inclusive' | 'exclusive';
  buyerHasTaxId?: boolean;
  /** The order's source; absent is unknown (#4437). */
  sourceConnectionId?: string;
  /** Absent is unknown (#4437). */
  paymentMethod?: Exclude<PaymentMethod, 'unknown'>;
  /** Absent is unknown, never a defaulted `false` (#4437). */
  buyerWantsInvoice?: boolean;
}

/**
 * The in-progress, NEVER-SAVED rule candidate a dry run tests - the same
 * scoping fields `CreateSalesDocumentRuleInput` carries, minus the effective
 * window and provenance (a dry run tests conditions, not a calendar).
 */
export interface DryRunSalesDocumentRuleInput {
  country: string;
  conditions: SalesDocumentConditionInput[];
  documentKind: SalesDocumentKind;
  connectionId: string;
  sampleOrder: SalesDocumentDryRunSampleOrderInput;
}

/**
 * Mirrors the backend `SalesDocumentDryRunResultDto` (#3191) - the same
 * `SalesDocumentDecision` shape `SalesDocumentMarketOutcome` mirrors, plus
 * `decidedBy`, set only on `kind === 'route'`: `candidate` when the rule
 * being drafted is what matched, `saved-rule` when a DIFFERENT already-saved
 * rule matched, `country-default` when no rule matched and the tier-2
 * country default decided. Deliberately three-valued rather than a boolean -
 * the backend's `ruleId` is absent for a country default too, and reading
 * that absence as "an already-saved rule decided this" is exactly what the
 * domain type says must never be implied.
 */
export interface SalesDocumentDryRunResult {
  kind: 'route' | 'aggregate' | 'unresolved';
  /** Set when `kind === 'route'`. `null` marks a self-routing destination. */
  documentKind?: SalesDocumentKind | string | null;
  /** Set when `kind === 'route'` or `kind === 'aggregate'`. */
  connectionId?: string;
  /** Set when `kind === 'unresolved'` - a `SalesDocumentUnresolvedReasonValue`. */
  reason?: string;
  /** Set when `kind === 'route'` - see the field-level rationale above. */
  decidedBy?: 'candidate' | 'saved-rule' | 'country-default';
  /** How the ladder reached the decision, condition by condition (#4437). */
  trace?: SalesDocumentRoutingTrace;
}

/** The id a dry run gives the candidate rule inside its trace (core `SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID`). */
export const SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID = '__dry-run-candidate__';
