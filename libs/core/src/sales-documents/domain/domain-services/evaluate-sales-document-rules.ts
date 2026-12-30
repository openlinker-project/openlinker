/**
 * Evaluate Sales-Document Rules (#2170, ADR-041 decision 5, narrowed)
 *
 * The country-agnostic rule engine ADR-041 decision 5 deferred and #2170
 * ships: given an order-fact PROJECTION (never the `Order` entity, never an
 * injected `orders`/`customers` token — see `SalesDocumentOrderFacts`'s own
 * doc comment) plus the caller-loaded rules/defaults for the order's own
 * country and for `★ Rest of world`, resolves AT MOST ONE
 * `(documentKind, connectionId)` pair through the four-tier fallback ladder:
 *
 *   1. A rule match for the order's own country.
 *   2. No match → the country's LAST ROW (#4507): `document` routes to its
 *      kind and connection, `hold` holds the order (`country-set-to-hold`).
 *   3. The last row is `inherit`, or the country has NO row (which reads the
 *      same, so adding a rule never changes the last row) → fall through to
 *      `★ Rest of world`, evaluated by the identical two tiers.
 *   4. Nothing above applies → `unresolved`: `no-matching-rule` when either
 *      scope carries a rule or a row, `no-configuration-for-country` when
 *      neither does.
 *
 * Plain function, no NestJS, no I/O — the caller (a future application
 * service) is responsible for loading the country's rules/defaults, `★ Rest of
 * world`'s rules/defaults, and every `SalesDocumentThresholdFact` any loaded
 * rule's conditions reference, and for supplying `now` explicitly (never
 * `new Date()` inside a pure function) so effective-date filtering stays
 * deterministic and testable.
 *
 * NO PRIORITY FIELD (#2170's deliberate narrowing of ADR-041 decision 5's own
 * sketch): two rules in the SAME scope that both match the SAME order resolve
 * `unresolved`/`conflicting-rules-equal-priority` — there is no priority
 * number to silently pick a winner with. This is DISTINCT from the save-time
 * conflict guard (`assertNoSalesDocumentRuleConflict`), which rejects two
 * rules sharing the identical `conditionsHash`; two rules with DIFFERENT
 * conditions can still both legitimately match one real order (e.g. "buyer
 * has no tax id" and "order country is PL" could both be true at once), and
 * that is exactly the runtime ambiguity this reason exists to catch.
 *
 * NEVER A SILENT FX CONVERSION: an `orderTotalGross` condition's own
 * `currency` is compared against the order's OWN `currency` with no
 * conversion step. Since #4437 a mismatch reads `no` - the order falls to the
 * next rule or the default - instead of holding it as
 * `threshold-currency-mismatch` (that reason stays in the vocabulary for
 * historic rows only). The FX stamp (ADR-040) is analytics-only and
 * explicitly forbidden as a fiscal-document rate source, so this evaluator
 * must never reach for it (and does not import anything that could).
 *
 * TRI-STATE (#4437): every condition reads `yes`, `no` or `unknown`, and a
 * rule matches only when all read `yes`. An absent fact is `unknown`, which
 * never matches - also for `sourceConnection notIn`.
 *
 * @module libs/core/src/sales-documents/domain/domain-services
 * @see docs/architecture/adrs/041-sales-document-routing-policy.md
 */
import type { SalesDocumentUnresolvedReason } from '../types/sales-document-reason.types';
import type { SalesDocumentDecision } from '../types/sales-document-decision.types';
import type { SalesDocumentCondition } from '../types/sales-document-condition.types';
import type {
  SalesDocumentConditionTrace,
  SalesDocumentRoutingTrace,
  SalesDocumentRuleTrace,
  SalesDocumentTraceScope,
  SalesDocumentTraceTier,
} from '../types/sales-document-routing-trace.types';
import {
  SALES_DOCUMENT_REST_OF_WORLD_COUNTRY,
  type SalesDocumentCountryDefaultFact,
  type SalesDocumentOrderFacts,
  type SalesDocumentRuleFact,
} from '../types/sales-document-order-facts.types';

export interface SalesDocumentRuleEngineInput {
  readonly order: SalesDocumentOrderFacts;
  /** Rules scoped to the order's own country, already loaded by the caller. */
  readonly countryRules: readonly SalesDocumentRuleFact[];
  /** Country defaults for the order's own country. */
  readonly countryDefaults: readonly SalesDocumentCountryDefaultFact[];
  /** Rules scoped to `★ Rest of world` (`SALES_DOCUMENT_REST_OF_WORLD_COUNTRY`). */
  readonly restOfWorldRules: readonly SalesDocumentRuleFact[];
  /** Country defaults for `★ Rest of world`. */
  readonly restOfWorldDefaults: readonly SalesDocumentCountryDefaultFact[];
  /**
   * Fallback instant for effective-date filtering, used only when the order
   * carries no `placedAt` - never read from the system clock inside this
   * function. Since #4488 a rule's dates are compared with when the ORDER was
   * placed, so a re-evaluated order answers as it would have when it arrived.
   */
  readonly now: Date;
}

type ScopeResult =
  // `ruleId` is present only for a tier-1 rule match — see this module's own
  // doc comment on `SalesDocumentDecision.route.ruleId` (#3186). A tier-2
  // country default carries none.
  | { kind: 'route'; documentKind: string; connectionId: string; ruleId?: string }
  | { kind: 'no-match' }
  | { kind: 'ambiguous-rules' }
  | { kind: 'ambiguous-defaults' }
  | { kind: 'net-priced' }
  | { kind: 'hold' };

function isEffective(rule: SalesDocumentRuleFact, at: Date): boolean {
  if (rule.effectiveFrom.getTime() > at.getTime()) return false;
  if (rule.effectiveTo !== null && rule.effectiveTo.getTime() < at.getTime()) return false;
  return true;
}

/** #4488: a draft never routes, never collides, and is never traced. */
function activeOnly(rules: readonly SalesDocumentRuleFact[]): SalesDocumentRuleFact[] {
  return rules.filter((rule) => rule.status !== 'draft');
}

type ConditionReading = Omit<SalesDocumentConditionTrace, 'index' | 'field'>;

function known<T>(fact: T | null | undefined, test: (value: T) => boolean): ConditionReading {
  if (fact === null || fact === undefined) return { result: 'unknown' };
  return { result: test(fact) ? 'yes' : 'no' };
}

/** Read one condition against the order: `yes`, `no`, or `unknown` (never matches). */
function evaluateCondition(
  condition: SalesDocumentCondition,
  order: SalesDocumentOrderFacts,
): ConditionReading {
  switch (condition.field) {
    case 'buyerHasTaxId':
      return known(order.buyerHasTaxId, (value) => value === condition.value);
    case 'buyerWantsInvoice':
      return known(order.buyerWantsInvoice, (value) => value === condition.value);
    case 'orderCountry':
      // Case-insensitive by design (#3176, review finding 2). `createRule` folds
      // a NEW rule's condition value to uppercase, but an install that authored
      // `orderCountry eq 'pl'` before this release still carries the stray-case
      // value, and folding here rather than rewriting the jsonb keeps
      // `conditions_hash` consistent with the row it describes.
      return { result: order.country.toUpperCase() === condition.value.toUpperCase() ? 'yes' : 'no' };
    case 'orderCurrency':
      return { result: order.currency.toUpperCase() === condition.value ? 'yes' : 'no' };
    case 'sourceConnection':
      // Unknown stays unknown for `notIn` too: "any channel but X" is a claim
      // about a channel, and an order with no channel is not evidence for it.
      return known(order.sourceConnectionId, (value) =>
        condition.values.includes(value) === (condition.op === 'in'),
      );
    case 'paymentMethod':
      return known(order.paymentMethod, (value) => condition.values.includes(value));
    case 'orderTotalGross': {
      // NEVER a conversion: a rule priced in one currency simply does not match
      // an order priced in another, so the order falls to the next rule or the
      // default (#4437, replacing the `threshold-currency-mismatch` hold). Read
      // before the tax treatment, because a rule that cannot match is no reason
      // to hold an order as net-priced.
      if (condition.currency !== order.currency.toUpperCase()) {
        return { result: 'no', note: 'currency-mismatch' };
      }
      // Only an EXPLICIT `'inclusive'` makes the total comparable (review
      // finding 11): a missing treatment is not "known to be gross".
      if (order.taxTreatment !== 'inclusive') {
        return { result: 'unknown', note: 'net-priced' };
      }
      // Compared as NUMBERS: `order.totalGross` is already a JS number, so no
      // comparison can be more exact than that operand, and
      // `isDecimalAmountString` has already rejected anything `Number()` could misread.
      const amount = Number(condition.amount);
      const matches = condition.op === 'gte' ? order.totalGross >= amount : order.totalGross < amount;
      return { result: matches ? 'yes' : 'no' };
    }
  }
}

function traceRule(
  rule: SalesDocumentRuleFact,
  scope: SalesDocumentTraceScope,
  order: SalesDocumentOrderFacts,
  now: Date,
): SalesDocumentRuleTrace {
  const inForce = isEffective(rule, now);
  const conditions = rule.conditions.map((condition, index) => ({
    index,
    field: condition.field,
    ...evaluateCondition(condition, order),
  }));
  return {
    ruleId: rule.id,
    scope,
    inForce,
    matched: inForce && conditions.every((condition) => condition.result === 'yes'),
    conditions,
  };
}

/** Tiers 1 + 2 for ONE scope (a real country, or `★ Rest of world`). */
function evaluateScope(
  traces: readonly SalesDocumentRuleTrace[],
  rules: readonly SalesDocumentRuleFact[],
  defaults: readonly SalesDocumentCountryDefaultFact[],
): ScopeResult {
  const matched = rules.filter((_, index) => traces[index].matched);
  if (matched.length === 1) {
    return {
      kind: 'route',
      documentKind: matched[0].documentKind,
      connectionId: matched[0].connectionId,
      ruleId: matched[0].id,
    };
  }
  if (matched.length > 1) {
    return { kind: 'ambiguous-rules' };
  }
  // A rule that would have matched but for a net-priced total holds the order
  // rather than letting it fall to the default: the default would be a guess
  // about a figure this engine cannot read. Every OTHER condition must be a
  // plain `yes`: an `unknown` never matches, so that rule would not have
  // matched with a gross total either and has no claim to hold the order.
  const netPricedHold = traces.some(
    (trace) =>
      trace.inForce &&
      trace.conditions.some((condition) => condition.note === 'net-priced') &&
      trace.conditions.every(
        (condition) => condition.result === 'yes' || condition.note === 'net-priced',
      ),
  );
  if (netPricedHold) {
    return { kind: 'net-priced' };
  }

  return readLastRow(defaults);
}

/**
 * Tier 2: the scope's last row (#4507). No row and `inherit` both read
 * `no-match`, which sends a country on to `★ Rest of world`. Two rows (only a
 * pre-#3177 install can hold them) stay a genuine ambiguity this mechanism
 * does not silently resolve.
 */
function readLastRow(defaults: readonly SalesDocumentCountryDefaultFact[]): ScopeResult {
  if (defaults.length > 1) return { kind: 'ambiguous-defaults' };
  const row = defaults[0];
  if (row === undefined) return { kind: 'no-match' };
  const mode = row.mode ?? 'document';
  if (mode === 'inherit') return { kind: 'no-match' };
  if (mode === 'document' && row.documentKind !== null && row.connectionId !== null) {
    return { kind: 'route', documentKind: row.documentKind, connectionId: row.connectionId };
  }
  // `hold`, or a `document` row missing its target (the CHECK forbids it):
  // fail closed - a fiscal document is never routed on a guess.
  return { kind: 'hold' };
}

/** Map a scope's non-route result to the decision it produces. */
function unresolvedFor(result: Exclude<ScopeResult, { kind: 'route' }>, configured: boolean): SalesDocumentDecision {
  if (result.kind === 'net-priced') return { kind: 'unresolved', reason: 'net-priced-order' };
  if (result.kind === 'hold') return { kind: 'unresolved', reason: 'country-set-to-hold' };
  if (result.kind === 'ambiguous-rules') {
    return { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' };
  }
  if (!configured) return { kind: 'unresolved', reason: 'no-configuration-for-country' };
  if (result.kind === 'ambiguous-defaults') {
    return { kind: 'unresolved', reason: 'ambiguous-connection-no-primary' };
  }
  return { kind: 'unresolved', reason: 'no-matching-rule' };
}

function routeFrom(result: Extract<ScopeResult, { kind: 'route' }>): SalesDocumentDecision {
  return {
    kind: 'route',
    documentKind: result.documentKind,
    connectionId: result.connectionId,
    ...(result.ruleId !== undefined ? { ruleId: result.ruleId } : {}),
  };
}

function heldTier(decision: SalesDocumentDecision): SalesDocumentTraceTier {
  return decision.kind === 'unresolved' && decision.reason === 'conflicting-rules-equal-priority'
    ? 'held-two'
    : 'held-none';
}

/**
 * Resolve the decision for one order AND explain it: the tier that decided,
 * whether `★ Rest of world` was skipped, and every consulted rule's
 * per-condition reading. See the module doc comment for the ladder.
 */
export function traceSalesDocumentRules(input: SalesDocumentRuleEngineInput): SalesDocumentRoutingTrace {
  const trace = traceRulesAndDefaults(input);
  const { decision } = trace;
  // ADR-093: the account's own choice stands above the last row of a country and
  // below every rule. What holds an order on purpose or for safety (two rules, a
  // net price, a country set to hold) keeps holding it.
  const undecided =
    decision.kind === 'route'
      ? decision.ruleId === undefined
      : decision.kind === 'unresolved' && REASONS_WITHOUT_AN_ANSWER.includes(decision.reason);
  const chosen = undecided ? readAccountChoice(input.order) : null;
  return chosen ? { ...trace, decision: chosen, tier: 'account' } : trace;
}

const REASONS_WITHOUT_AN_ANSWER: readonly SalesDocumentUnresolvedReason[] = [
  'no-matching-rule',
  'no-configuration-for-country',
  'ambiguous-connection-no-primary',
];

function readAccountChoice({
  accountIssuers,
  buyerHasTaxId,
  buyerWantsInvoice,
}: SalesDocumentOrderFacts): SalesDocumentDecision | null {
  const { invoice, receipt } = accountIssuers ?? {};
  // With both, a company or a buyer who asked gets the invoice.
  if (invoice && (!receipt || buyerHasTaxId === true || buyerWantsInvoice === true)) {
    return { kind: 'route', documentKind: 'invoice', connectionId: invoice };
  }
  if (receipt) return { kind: 'route', documentKind: 'fiscal-receipt', connectionId: receipt };
  return invoice === null || receipt === null
    ? { kind: 'unresolved', reason: 'account-without-documents' }
    : null;
}

function traceRulesAndDefaults(input: SalesDocumentRuleEngineInput): SalesDocumentRoutingTrace {
  const { order, restOfWorldDefaults } = input;
  // An order with no delivery country carries `'*'`: its own country IS Rest of
  // world, so the country tier is skipped rather than evaluating `'*'` twice.
  const noCountry = order.country === SALES_DOCUMENT_REST_OF_WORLD_COUNTRY;
  const countryDefaults = noCountry ? [] : input.countryDefaults;
  const countryRules = noCountry ? [] : activeOnly(input.countryRules);
  const restOfWorldRules = activeOnly(input.restOfWorldRules);
  const now = order.placedAt ?? input.now;

  const countryTraces = countryRules.map((rule) => traceRule(rule, 'country', order, now));
  const countryResult = evaluateScope(countryTraces, countryRules, countryDefaults);

  if (countryResult.kind === 'route') {
    return {
      decision: routeFrom(countryResult),
      tier: countryResult.ruleId !== undefined ? 'rule' : 'default',
      restOfWorldSkipped: true,
      rules: countryTraces,
    };
  }
  // Anything but a plain no-match is a decision this country made (two rules,
  // a net-priced total, the last row's `hold`): `★ Rest of world` must not
  // override it.
  if (countryResult.kind !== 'no-match') {
    const decision = unresolvedFor(countryResult, true);
    return { decision, tier: heldTier(decision), restOfWorldSkipped: true, rules: countryTraces };
  }

  // Tier 3: no rule matched and the last row inherits (or there is none) -
  // evaluate `★ Rest of world` by the identical ladder.
  const rowTraces = restOfWorldRules.map((rule) => traceRule(rule, 'rest-of-world', order, now));
  // An `inherit` row configures nothing: it only says "ask Rest of world".
  const configured =
    countryRules.length > 0 ||
    countryDefaults.some((row) => row.mode !== 'inherit') ||
    restOfWorldRules.length > 0 ||
    restOfWorldDefaults.some((row) => row.mode !== 'inherit');
  const rowResult = evaluateScope(rowTraces, restOfWorldRules, restOfWorldDefaults);
  const rules = [...countryTraces, ...rowTraces];
  if (rowResult.kind === 'route') {
    return { decision: routeFrom(rowResult), tier: 'world', restOfWorldSkipped: false, rules };
  }
  // Tier 4 is the unconfigured arm of `unresolvedFor`.
  const decision = unresolvedFor(rowResult, configured);
  return { decision, tier: heldTier(decision), restOfWorldSkipped: false, rules };
}

/**
 * Resolve the sales-document routing decision for one order via the
 * country-agnostic rule engine. One code path with the trace, so the answer
 * and its explanation cannot drift.
 */
export function evaluateSalesDocumentRules(input: SalesDocumentRuleEngineInput): SalesDocumentDecision {
  return traceSalesDocumentRules(input).decision;
}

// Re-exported for callers that only need the scoping constant, mirroring the
// pattern `readSalesDocumentRouting` already establishes for this concern.
export { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY };
