/**
 * Sales-Document Routing Trace Types (#4437)
 *
 * WHY an order got its document: the decision `evaluateSalesDocumentRules`
 * returns, plus which tier of the fallback ladder produced it and how every
 * consulted rule's conditions read against the order. Produced by
 * `traceSalesDocumentRules`; the evaluator is `trace(...).decision`, so the
 * explanation and the answer cannot disagree.
 *
 * @module libs/core/src/sales-documents/domain/types
 * @see docs/architecture/adrs/041-sales-document-routing-policy.md
 */
import type { SalesDocumentConditionField } from './sales-document-condition.types';
import type { SalesDocumentDecision } from './sales-document-decision.types';

/**
 * One condition read against one order. `unknown` means the order does not
 * carry the fact; it never matches, for any operator.
 */
export const SalesDocumentConditionResultValues = ['yes', 'no', 'unknown'] as const;
export type SalesDocumentConditionResult = (typeof SalesDocumentConditionResultValues)[number];

/**
 * Why an amount condition read the way it did, when that is not the plain
 * comparison: `currency-mismatch` (the rule's amount is in another currency,
 * result `no`) or `net-priced` (the order total is not known to be gross,
 * result `unknown`).
 */
export const SalesDocumentConditionNoteValues = ['currency-mismatch', 'net-priced'] as const;
export type SalesDocumentConditionNote = (typeof SalesDocumentConditionNoteValues)[number];

export interface SalesDocumentConditionTrace {
  /** Position in the rule's `conditions` array. */
  readonly index: number;
  readonly field: SalesDocumentConditionField;
  readonly result: SalesDocumentConditionResult;
  readonly note?: SalesDocumentConditionNote;
}

/** Which scope a consulted rule belongs to. */
export const SalesDocumentTraceScopeValues = ['country', 'rest-of-world'] as const;
export type SalesDocumentTraceScope = (typeof SalesDocumentTraceScopeValues)[number];

export interface SalesDocumentRuleTrace {
  readonly ruleId: string;
  readonly scope: SalesDocumentTraceScope;
  /** Inside its effective window at the evaluation instant. */
  readonly inForce: boolean;
  /** In force and every condition read `yes`. */
  readonly matched: boolean;
  readonly conditions: readonly SalesDocumentConditionTrace[];
}

/**
 * The ladder step that produced the decision:
 * - `rule`      - one rule of the order's own country matched;
 * - `default`   - no country rule matched, the country default decided;
 * - `account`   - no rule matched, the choice made for the selling account decided (ADR-093);
 * - `world`     - the country carries no settings, `Rest of world` decided (by rule or default);
 * - `held-two`  - two or more rules matched, so the order is held;
 * - `held-none` - held for any other reason (no default, ambiguous defaults, net-priced order, nothing configured).
 */
export const SalesDocumentTraceTierValues = ['rule', 'default', 'account', 'world', 'held-two', 'held-none'] as const;
export type SalesDocumentTraceTier = (typeof SalesDocumentTraceTierValues)[number];

export interface SalesDocumentRoutingTrace {
  readonly decision: SalesDocumentDecision;
  readonly tier: SalesDocumentTraceTier;
  /** `Rest of world` was not consulted because the order's own country carries settings. */
  readonly restOfWorldSkipped: boolean;
  /** Every rule of every CONSULTED scope, in input order. */
  readonly rules: readonly SalesDocumentRuleTrace[];
}
