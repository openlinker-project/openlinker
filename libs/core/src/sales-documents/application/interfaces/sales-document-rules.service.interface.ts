/**
 * Sales-Document Rules Service Interface (#2170, #2186)
 *
 * @module libs/core/src/sales-documents/application/interfaces
 */
import type { SalesDocumentRule } from '../../domain/entities/sales-document-rule.entity';
import type { SalesDocumentCountryDefault } from '../../domain/entities/sales-document-country-default.entity';
import type { SalesDocumentThreshold } from '../../domain/entities/sales-document-threshold.entity';
import type { SalesDocumentCountryAcknowledgment } from '../../domain/entities/sales-document-country-acknowledgment.entity';
import type {
  SalesDocumentCountryDefaultInput,
  SalesDocumentRuleInput,
  SalesDocumentRuleOverlapCheckInput,
  SalesDocumentRuleUpdateInput,
} from '../../domain/types/sales-document-rule-write.types';
import type { SalesDocumentDecision } from '../../domain/types/sales-document-decision.types';
import type { SalesDocumentOrderFacts } from '../../domain/types/sales-document-order-facts.types';
import type { SalesDocumentCountrySummary } from '../../domain/types/sales-document-country-summary.types';
import type { SalesDocumentRuleOverlapVerdict } from '../../domain/domain-services/detect-sales-document-rule-overlap';
import type {
  SalesDocumentDryRunCandidate,
  SalesDocumentPreviewCandidate,
} from '../../domain/types/sales-document-dry-run.types';
import type { SalesDocumentRoutingTrace } from '../../domain/types/sales-document-routing-trace.types';

export interface ISalesDocumentRulesService {
  listRules(country: string): Promise<SalesDocumentRule[]>;

  /**
   * Create a rule. Runs the write-path conflict guard (same country + same
   * `conditionsHash` + overlapping effective range + a DIFFERENT connection
   * → `SalesDocumentRuleConflictException`) and narrows every condition through
   * `isSalesDocumentCondition` before persisting, so a malformed one is refused
   * at authoring time rather than silently reading as "never matches" at
   * evaluation time. The threshold-ref resolution check this used to run went
   * with the refs themselves (#3189 inlined the amount). An `active` rule (the
   * default) also passes the overlap gate {@link enableRule} runs (#4488), so
   * no way of making a rule active skips it; a draft skips both. Auto-clears any existing no-document
   * acknowledgment for `input.country` as part of the same write (#2186) — a
   * real configuration and an acknowledgment can never coexist.
   */
  createRule(input: SalesDocumentRuleInput): Promise<SalesDocumentRule>;

  /** One rule by id; throws `SalesDocumentRuleNotFoundException` when absent (#4488). */
  getRule(id: string): Promise<SalesDocumentRule>;

  /**
   * Edit a saved rule (#4488). Absent fields keep their stored value. A rule
   * that is (or becomes) `active` passes the same gate {@link enableRule}
   * does, so an edit can never leave two active rules colliding.
   */
  updateRule(id: string, input: SalesDocumentRuleUpdateInput): Promise<SalesDocumentRule>;

  /**
   * Make a draft route (#4488). Throws `SalesDocumentRuleOverlapException`
   * naming every active rule it would collide with; enabling an active rule
   * is a no-op that returns it unchanged.
   */
  enableRule(id: string): Promise<SalesDocumentRule>;

  /** Back to draft (#4488): the rule stops routing and stops colliding. */
  disableRule(id: string): Promise<SalesDocumentRule>;

  /**
   * For each rule, the ids of the ACTIVE rules it can match an order with
   * (#4488). A draft is reported too ("would collide if enabled"); a rule is
   * never reported against itself.
   */
  findOverlapsWith(rules: readonly SalesDocumentRule[]): Promise<Map<string, string[]>>;

  /**
   * Would this draft rule match the same order as one already saved (#3190)?
   *
   * A READ - it persists nothing and refuses nothing. The engine holding an
   * order on two matching rules is correct behaviour (ADR-041 never silently
   * picks one); what was missing is anyone finding out before the save. The
   * write path is deliberately NOT gated on this, and the asymmetry with the
   * browser (which refuses the save outright) is intentional - see the
   * `#3190` paragraph in `docs/architecture-overview.md` for why a held order
   * is not the class of silent-wrong-outcome that #2610 made server-side.
   */
  detectRuleOverlap(
    input: SalesDocumentRuleOverlapCheckInput
  ): Promise<SalesDocumentRuleOverlapVerdict>;

  /** Returns the deleted rule, so the caller can re-decide what it routed (#4488). */
  deleteRule(id: string): Promise<SalesDocumentRule>;

  /**
   * Batch lookup by id (#3186) — every rule named by `ids`, in no particular
   * order, an id naming a since-deleted rule simply absent from the result.
   * Backs the per-order sales-document projection's "Why this kind?"
   * disclosure, which resolves a whole page's matched rules in one call.
   */
  getRulesByIds(ids: readonly string[]): Promise<SalesDocumentRule[]>;

  listCountryDefaults(country: string): Promise<SalesDocumentCountryDefault[]>;

  /**
   * Auto-clears any existing no-document acknowledgment for `input.country`
   * as part of the same write (#2186) — see `createRule`.
   */
  upsertCountryDefault(
    input: SalesDocumentCountryDefaultInput
  ): Promise<SalesDocumentCountryDefault>;

  /** Returns the deleted default, so the caller can re-decide its country (#4488). */
  deleteCountryDefault(id: string): Promise<SalesDocumentCountryDefault>;

  listThresholds(): Promise<SalesDocumentThreshold[]>;

  /**
   * Load the order's own country's rules/defaults, `★ Rest of world`'s
   * rules/defaults, and every threshold, then delegate to the pure
   * `evaluateSalesDocumentRules`. `now` defaults to the system clock — pass it
   * explicitly in tests for determinism.
   */
  resolveRouting(order: SalesDocumentOrderFacts, now?: Date): Promise<SalesDocumentDecision>;

  /**
   * Batch counterpart of {@link resolveRouting} (#2516): one decision per
   * entry of `orders`, in the same order, resolved from rules and defaults
   * loaded ONCE for the whole batch rather than once per order.
   *
   * It exists because the per-order sales-document projection (ADR-065) states
   * which document an order that has none yet is routed to, and a page of
   * orders would otherwise pay `resolveRouting`'s five reads per row. The
   * evaluation itself is the same pure `evaluateSalesDocumentRules` call, so a
   * single order resolves identically through either method.
   *
   * `now` defaults to the system clock and is applied to EVERY entry, so one
   * batch is evaluated against one instant - pass it explicitly in tests.
   * Returns `[]` for an empty input.
   */
  /**
   * `candidate` (#4488) folds an unsaved rule into its country's rules under
   * {@link SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID}, so a decision routed by
   * it carries that id - the preview counts those. A candidate SET (#4507)
   * folds several unsaved rules and, optionally, a replacement last row.
   */
  resolveRoutingBatch(
    orders: readonly SalesDocumentOrderFacts[],
    now?: Date,
    candidate?: SalesDocumentPreviewCandidate
  ): Promise<SalesDocumentDecision[]>;

  /**
   * {@link resolveRoutingBatch} with each order's trace kept (#4437): the
   * same reads and the same evaluation, so `trace.decision` is exactly what
   * `resolveRoutingBatch` returns for that entry, `candidate` included.
   */
  traceRoutingBatch(
    orders: readonly SalesDocumentOrderFacts[],
    now?: Date,
    candidate?: SalesDocumentPreviewCandidate
  ): Promise<SalesDocumentRoutingTrace[]>;

  /**
   * Every country carrying any rule, country default, or no-document
   * acknowledgment (#2186) — merged by country, defaulting a missing side to
   * `0` / `null` rather than dropping the row. No pagination — see the
   * issue's own § Assumptions.
   */
  listConfiguredCountries(): Promise<SalesDocumentCountrySummary[]>;

  /**
   * Persist "this market intentionally has no sales document configured".
   * Rejects with `SalesDocumentCountryAlreadyConfiguredException` when the
   * country already carries any active rule or country default (#2186) —
   * the mirror-image of `createRule` / `upsertCountryDefault`'s auto-clear,
   * so a real configuration and an acknowledgment can never coexist from
   * either write direction.
   */
  acknowledgeNoDocument(country: string): Promise<SalesDocumentCountryAcknowledgment>;

  /** Idempotent — clearing an already-unacknowledged country is a no-op. */
  clearAcknowledgment(country: string): Promise<void>;

  /**
   * Dry-run an in-progress, NEVER-PERSISTED rule candidate against a sample
   * order (#3191): "what would this order get if I saved this rule?".
   * Writes NOTHING — no `sales_document_rules` row, no country-default
   * change, no acknowledgment clear — and is safe to call repeatedly with the
   * same or a different candidate.
   *
   * Loads the SAME persisted rules/defaults `resolveRouting` would (the order's
   * own country, plus `★ Rest of world`), folds the candidate into whichever of
   * those two scopes it would actually occupy once saved — `candidate.country`
   * compared against `sampleOrder.country`, never both unconditionally — and
   * delegates to the identical pure `evaluateSalesDocumentRules`. A candidate
   * scoped to a country the sample order is not delivering to therefore never
   * enters the evaluation, exactly as it would not once saved either.
   *
   * The candidate is evaluated as always-effective (no `effectiveFrom` /
   * `effectiveTo` window) — a dry run tests conditions, not a calendar — and
   * is stamped with the reserved sentinel id
   * `SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID` so a caller can tell "the
   * candidate itself matched" apart from "an already-saved rule matched".
   * `now` defaults to the system clock — pass it explicitly in tests.
   *
   * Returns the full trace (#4437); the decision is `trace.decision`.
   */
  dryRunRule(
    candidate: SalesDocumentDryRunCandidate,
    sampleOrder: SalesDocumentOrderFacts,
    now?: Date,
  ): Promise<SalesDocumentRoutingTrace>;
}
