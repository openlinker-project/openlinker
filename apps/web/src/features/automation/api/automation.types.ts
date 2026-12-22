/**
 * Automation Types (#2364)
 *
 * The view-model surface of the #2363 automation API, plus locally-declared
 * copies of the backend's closed unions.
 *
 * **The unions are re-declared, not imported.** `apps/web` has no
 * `@openlinker/*` dependency (#591), so the browser bundle cannot reach
 * `@openlinker/core/automation`. They are copies by necessity — which is why
 * nothing in this feature ever *decides* anything from them: the legality
 * matrix, the per-action availability and the per-rule step availability all
 * arrive from `GET /automations/vocabulary` and the rule responses. These
 * arrays exist to parse and to render in a stable order, never to be the
 * source of truth for what a trigger may do.
 *
 * @module apps/web/src/features/automation/api
 */

/**
 * The gift promotions trigger and step (#3940). They are automation rules, but
 * "add a gift" is composed on the gift promotions page, so the generic index,
 * composer and vocabulary leave them out; the run log still names them.
 */
export const GIFT_AUTOMATION_TRIGGER = 'order.ingested';
export const GIFT_AUTOMATION_ACTION = 'add-gift';

/** The triggers, in the order the index lists them (the design's own sequence). */
export const AUTOMATION_TRIGGER_VALUES = [
  'order.received',
  'order.paid',
  'order.hold.placed',
  'order.hold.released',
  'order.on_hold_for',
  'order.dispatch_deadline_near',
  'order.packed',
  'order.shipped',
  'order.delivered',
  'order.cancelled',
  'order.document_issued',
  'return.received',
  'return.disposed',
  'inventory.reservation_shortfall',
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGER_VALUES)[number];

export function isAutomationTrigger(value: unknown): value is AutomationTrigger {
  return (
    typeof value === 'string' &&
    (AUTOMATION_TRIGGER_VALUES as readonly string[]).includes(value)
  );
}

/** The six v1 actions. Only one of them can actually run — see `AutomationActionAvailability`. */
export const AUTOMATION_ACTION_VALUES = [
  'issue-sales-document',
  'dispatch-shipment',
  'relay-status-to-source',
  'send-email',
  'place-hold',
  'release-hold',
] as const;
export type AutomationActionKind = (typeof AUTOMATION_ACTION_VALUES)[number];

/**
 * How reachable an action's underlying operation is in this build.
 *
 * Three-valued because the truth is three-valued: `send-email` genuinely works
 * from the API process and genuinely does not from the background worker, so
 * neither `available` nor `unavailable` describes it.
 */
export const AUTOMATION_ACTION_AVAILABILITY_VALUES = [
  'available',
  'partial',
  'unavailable',
] as const;
export type AutomationActionAvailability =
  (typeof AUTOMATION_ACTION_AVAILABILITY_VALUES)[number];

/** How a trigger fires: on a write, or on a clock crossing. */
export const AUTOMATION_FIRING_MODE_VALUES = ['edge', 'deadline-sweep'] as const;
export type AutomationFiringMode = (typeof AUTOMATION_FIRING_MODE_VALUES)[number];

/**
 * One action's availability in this build.
 *
 * `reason` is the BACKEND's own string and is rendered verbatim wherever it is
 * shown. Paraphrasing it would recreate the drift the backend's own
 * `AUTOMATION_ACTION_AVAILABILITY` docblock exists to prevent — an operator who
 * reads one sentence in the composer and a different one on a failed run cannot
 * tell which is lying. Note that because these strings arrive at runtime they
 * are outside `check-ui-vocabulary`'s reach; only this feature's own labels are
 * scanned.
 */
export interface AutomationActionAvailabilityEntry {
  action: string;
  availability: AutomationActionAvailability;
  reason: string | null;
}

export interface AutomationActionVocabulary extends AutomationActionAvailabilityEntry {
  /** Obeys the at-most-one rule when several rules match the same subject. */
  irreversible: boolean;
}

export interface AutomationTriggerVocabulary {
  value: AutomationTrigger;
  firingMode: AutomationFiringMode;
  /** The single `triggerConfig` key this trigger takes, or null for the parameterless six. */
  configKey: string | null;
  legalActions: string[];
  legalConditionFields: string[];
  /**
   * Whether anything in this build raises the event. A rule on a trigger that is
   * not emitted saves and never runs, which the UI says (#4408).
   */
  emitted: boolean;
}

export interface AutomationVocabulary {
  triggers: AutomationTriggerVocabulary[];
  actions: AutomationActionVocabulary[];
  conditionFields: string[];
  amountOps: string[];
  holdReasons: string[];
  stepBounds: { min: number; max: number };
  runOutcomes: string[];
  stepStatuses: string[];
  nonFiringReasons: string[];
  conditionOutcomes: string[];
  /** Closed machine reasons a step carries as `reasonCode` (#4417). */
  stepReasonCodes: string[];
}

export interface AutomationTriggerSummary {
  trigger: AutomationTrigger;
  ruleCount: number;
}

/**
 * One saved rule.
 *
 * `actionAvailability` is the field that makes this projection worth having: it
 * rides on EVERY rule response, so a rule the operator just saved carries, in
 * its own step order, whether each step can actually run. The write path
 * deliberately accepts all six actions, which is exactly why the response is
 * where an operator learns that the rule they armed can do nothing yet.
 */
export interface AutomationRule {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  triggerConfig: Record<string, unknown>;
  conditions: unknown[];
  actions: unknown[];
  definitionHash: string;
  isActive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  hasIrreversibleAction: boolean;
  actionAvailability: AutomationActionAvailabilityEntry[];
  moneyAckByUserId: string | null;
  moneyAckAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The newest recorded run. Filled by the rules list only (#4419); null elsewhere. */
  lastRun: AutomationRuleLastRun | null;
}

export interface AutomationRuleLastRun {
  outcome: string;
  firedAt: string;
}

/**
 * The per-rule fired log.
 *
 * `recordingAvailable` is not decoration. While it is `false`, an empty `runs`
 * says NOTHING about whether the rule fired — the run write path has not
 * landed. Treating the two as the same is how an operator concludes a working
 * rule is broken, so every consumer must branch on it before reading `runs`.
 */
export interface AutomationRunLog {
  runs: AutomationRun[];
  limit: number;
  hasMore: boolean;
  recordingAvailable: boolean;
  note: string | null;
}

/**
 * How one step ended (#2366).
 *
 * `skipped` exists on the STEP and not on the run outcome: it states one step's
 * relationship to its siblings — an earlier one failed, so this never ran. A run
 * as a whole is never "skipped". Recording it is what makes a skipped step
 * renderable at all; a silently missing step is indistinguishable from one that
 * was never configured.
 */
export const AUTOMATION_STEP_STATUS_VALUES = [
  'done',
  'nothing-to-do',
  'failed',
  'skipped',
] as const;
export type AutomationStepStatus = (typeof AUTOMATION_STEP_STATUS_VALUES)[number];

/**
 * One executed (or skipped) step of a firing.
 *
 * `detail` and `unavailableReason` are the BACKEND's sentences and are rendered
 * verbatim. `unavailableReason` is distinct from a failure on purpose: "not
 * built yet" and "it failed" lead to entirely different investigations.
 */
export interface AutomationStepReport {
  /** Who said it. `OpenLinker` when the statement is ours, not a third party's. */
  attributedTo: string;
  /** Their words, VERBATIM — never re-worded on the way to the screen. */
  message: string;
}

export interface AutomationStepResult {
  stepIndex: number;
  action: string;
  status: AutomationStepStatus;
  detail: string | null;
  /**
   * What the underlying operation actually said, and who said it (#2387).
   *
   * Rendered in preference to `detail` where present, because `detail` is
   * OpenLinker's sentence ABOUT the failure and this is the failure's own
   * words — an operator quoting a marketplace's refusal in a support ticket
   * needs the second, not a paraphrase of it.
   */
  report: AutomationStepReport | null;
  /** Where the step dispatched a job — the job detail is where technical failure detail lives. */
  syncJobId: string | null;
  unavailableReason: string | null;
  /** Why an add-gift step added nothing, as a code (#3945); null on runs that predate it. */
  reasonCode?: string | null;
}

/**
 * Why `Try again` is not offered (#2387).
 *
 * Mirrors the backend union. `rule-deleted` is deliberately NOT a failure: a rule
 * the operator deleted is a retry with no definition left to run.
 */
export const RETRY_REFUSAL_REASON_VALUES = [
  'not-failed',
  'rule-deleted',
  'subject-unsupported',
  'superseded',
  'retry-exhausted',
] as const;
export type RetryRefusalReason = (typeof RETRY_REFUSAL_REASON_VALUES)[number];

export interface AutomationRun {
  id: string;
  ruleId: string;
  ruleName: string;
  trigger: string;
  subjectKind: string;
  subjectId: string;
  outcome: string;
  /**
   * Per-step outcomes, in order. Typed `readonly unknown[]` server-side (#2385
   * may widen it), so the parse drops an unreadable step and counts it rather
   * than failing the whole log.
   */
  steps: AutomationStepResult[];
  /** Steps the server sent that this build could not read. Reported, never hidden. */
  unreadableStepCount: number;
  blockedByRuleIds: string[] | null;
  firedAt: string;
  /**
   * AF-X (#2387): this firing needs an operator's attention.
   *
   * **Derived by the SERVER and rendered here, never re-derived.** The rule needs
   * to know whether a different row retried this one, which no single row can
   * answer about itself — and a second copy of it in the browser is exactly the
   * drift the projection exists to prevent.
   */
  needsAttention: boolean;
  /** Whether `Try again` is offered. The endpoint enforces the same rule independently. */
  retryable: boolean;
  /** Why not, when `retryable` is false. An unrecognised code renders as raw text. */
  retryRefusalReason: string | null;
  /** When an operator said they handled it themselves. The run stays failed. */
  dismissedAt: string | null;
  dismissedByUserId: string | null;
  /** The failed run this one retries, or null for an ordinary firing. */
  retryOfRunId: string | null;
  supersededByRetry: boolean;
  /** The colliding rules of a `blocked` run, names frozen at write time (#4418). */
  blockedBy: AutomationRunBlockedBy[] | null;
  /** The number an operator reads: order or return number, resolved at read time (#4416). */
  subjectReference: string | null;
}

export interface AutomationRunBlockedBy {
  ruleId: string;
  /** Null when that rule was deleted and the run predates the frozen name. */
  ruleName: string | null;
}

// ── Dry run (#2366, spec §5.6a) ──────────────────────────────────────────────

/**
 * How a whole firing ended.
 *
 * `blocked` is declared and rendered but has NO producer in this build — the
 * at-most-one gate refuses colliding rules before dispatch and reports nothing
 * back, so nothing writes it. Dead rather than false.
 */
export const AUTOMATION_RUN_OUTCOME_VALUES = [
  'done',
  'failed',
  'nothing-to-do',
  'blocked',
] as const;
export type AutomationRunOutcome = (typeof AUTOMATION_RUN_OUTCOME_VALUES)[number];

/** Per-condition verdict. `unknown` and `currency-mismatch` are NOT `false`. */
export const AUTOMATION_CONDITION_OUTCOME_VALUES = [
  'true',
  'false',
  'unknown',
  'currency-mismatch',
] as const;
export type AutomationConditionOutcome = (typeof AUTOMATION_CONDITION_OUTCOME_VALUES)[number];

/** The closed reasons a rule did not fire. Codes, not prose — the copy module labels them. */
export const AUTOMATION_NON_FIRING_REASON_VALUES = [
  'trigger-mismatch',
  'unknown-trigger',
  'rule-inactive',
  'not-yet-effective',
  'no-longer-effective',
  'fact-precedes-rule',
  'fact-time-unknown',
  'illegal-trigger-action-pair',
  'no-actions',
  'trigger-config-invalid',
  'condition-not-met',
  'condition-fact-unknown',
  'condition-currency-mismatch',
] as const;
export type AutomationNonFiringReason = (typeof AUTOMATION_NON_FIRING_REASON_VALUES)[number];

/**
 * The five facts the evaluator used — a PROJECTION, never the order snapshot,
 * which carries buyer PII under `OL_STORE_PII`.
 *
 * `occurredAt: null` means UNKNOWN, never "no".
 */
export interface AutomationSubjectFacts {
  subjectKind: string;
  subjectId: string;
  occurredAt: string | null;
  sourceConnectionId: string | null;
  country: string | null;
  totalGross: number | null;
  currency: string | null;
}

export interface AutomationConditionTrace {
  field: string;
  /** The condition as stored. Rendered from its own fields; never paraphrased. */
  condition: Record<string, unknown>;
  outcome: AutomationConditionOutcome;
}

/** Names the collision AND which irreversible actions collided. */
export interface AutomationBlockedBy {
  collidingRuleIds: string[];
  actions: string[];
}

export interface AutomationVerdict {
  ruleId: string;
  ruleName: string;
  /** The rule the caller asked about. */
  isSubject: boolean;
  isActive: boolean;
  /** The evaluator matched it. NOT the sentence to arm on. */
  matches: boolean;
  /** `matches` AND the at-most-one gate let it through. THIS is the sentence to arm on. */
  wouldFire: boolean;
  nonFiringReason: AutomationNonFiringReason | null;
  conditionTraces: AutomationConditionTrace[];
  /** Matches, but the order predates the rule — it would NOT have fired for real. */
  retroactivityFloorWaived: boolean;
  blockedBy: AutomationBlockedBy | null;
  stepAvailability: AutomationActionAvailabilityEntry[];
}

export interface AutomationDryRunResult {
  trigger: string;
  facts: AutomationSubjectFacts;
  evaluatedAt: string;
  /** Every rule scoped to the trigger, plus the subject — so a collision is visible. */
  verdicts: AutomationVerdict[];
}

/**
 * Exactly one of `ruleId` / `rule`, enforced server-side.
 *
 * The composer always takes the `rule` (draft) arm — a draft has no id, and
 * sending both is a 400.
 */
export interface AutomationEvaluateInput {
  orderId: string;
  ruleId?: string;
  rule?: Omit<AutomationRuleWriteInput, 'moneyAcknowledged'>;
}

/** The four v1 condition fields (spec §5.5 divergence 2). */
export const AUTOMATION_CONDITION_FIELD_VALUES = [
  'sourceConnection',
  'orderCountry',
  'orderTotalGross',
  'holdReason',
] as const;
export type AutomationConditionField = (typeof AUTOMATION_CONDITION_FIELD_VALUES)[number];

/** Comparison operators an amount condition may use. Never inferred. */
export const AUTOMATION_AMOUNT_OP_VALUES = ['gte', 'lt'] as const;
export type AutomationAmountOp = (typeof AUTOMATION_AMOUNT_OP_VALUES)[number];

/**
 * The merge fields the composer may offer — a CLOSED list, and a deliberate
 * MIRROR of `AUTOMATION_MERGE_FIELDS` in
 * `libs/core/src/automation/domain/domain-services/render-automation-template.ts`.
 *
 * An open templating surface is a scripting language, which §6 refuses. An
 * unrecognised `{…}` is rendered VERBATIM as typed, never blanked: blanking
 * silently produces an email that reads as broken, whereas a visible
 * `{ordr.reference}` is a typo the operator can see and fix.
 *
 * **Eight, not the spec's nine, and the absentee is the point.** The backend
 * resolves eight; `{order.source}` has no resolvable source, so
 * `renderAutomationTemplate` returns it verbatim — meaning a composer that
 * OFFERED it shipped `Sold on {order.source}` to real buyers, literally, while
 * the step recorded `done`. Offering a field the backend cannot
 * render is a promise the composer makes and the backend cannot keep.
 *
 * `apps/web` has no `@openlinker/*` dependency, so this cannot be an import;
 * `scripts/check-automation-merge-field-mirror.mjs` (under `pnpm check:invariants`)
 * fails the build if the two token sets drift. What each token renders is
 * operator copy in `automation.mergeFields.tokens` (keyed by the token without
 * braces, dots camel-cased), and it must describe what the executor ACTUALLY
 * produces — see the mirror script's header.
 */
export const AUTOMATION_MERGE_FIELDS = [
  { token: '{order.reference}' },
  { token: '{order.total}' },
  { token: '{order.placedAt}' },
  { token: '{order.dispatchBy}' },
  { token: '{buyer.name}' },
  { token: '{shipment.tracking}' },
  { token: '{hold.reason}' },
  { token: '{rule.name}' },
] as const;

/**
 * The capability a connection must carry to appear in A2's carrier select.
 *
 * A MANIFEST capability, not a `CoreCapabilityValues` member — capability is
 * open at the registry boundary (#576). The plausible-looking
 * `'ShippingProvider'` is asserted NOT to be a core capability in
 * `adapter.types.spec.ts`; naming it wrong renders an empty select that reads
 * as "you have no carriers configured".
 */
export const AUTOMATION_CARRIER_CAPABILITY = 'ShippingProviderManager';

/**
 * The complete definition a write must carry.
 *
 * ONE type for both `POST /automations` and `PUT /automations/:id`, because the
 * backend takes the same body for both: `updateRule` re-validates and re-hashes
 * a COMPLETE input, which is exactly why that route is a `PUT` and not a
 * `PATCH`. A separate create type would imply a difference that does not exist.
 */
export interface AutomationRuleWriteInput {
  name: string;
  trigger: AutomationTrigger;
  triggerConfig: Record<string, unknown>;
  conditions: unknown[];
  actions: unknown[];
  isActive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  moneyAcknowledged?: boolean;
}
