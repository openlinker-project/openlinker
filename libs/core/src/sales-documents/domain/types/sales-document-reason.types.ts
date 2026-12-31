/**
 * Sales-Document Reason Types (#2100, ADR-041 decision 11)
 *
 * The two neutral vocabularies that answer "why does this order have no fiscal
 * document?". Both carry the SAME visibility contract (ADR-041 §54/§105):
 * persisted and operator-visible, **never log-only** — "OL silently declined to
 * issue" is exactly as opaque to an operator as a wrong pick would be dangerous.
 *
 * They stay TWO unions rather than one because they answer different questions
 * and are not interchangeable:
 *   - `SalesDocumentUnresolvedReason` — *routing could not decide*; a value the
 *     router returns.
 *   - `SalesDocumentGateBlockReason` — *routing decided (or explicitly did not)
 *     and issuance is still not allowed*; a value the gate produces about state
 *     outside the router's knowledge.
 * Collapsing them would let a caller answer "policy gap or operator-fixable data
 * gap?" only by string-matching. `'unresolved-routing'` is the one BRIDGE value:
 * the gate's record of having blocked on a router `unresolved`, whose own
 * `SalesDocumentUnresolvedReason` travels alongside it in the block detail.
 *
 * This module is a DEPENDENCY-FREE LEAF on purpose — no imports at all — so any
 * context (invoicing, orders, and later the router) can value-import it without
 * closing a CJS module-load cycle.
 *
 * @module libs/core/src/sales-documents/domain/types
 * @see docs/architecture/adrs/041-sales-document-routing-policy.md
 */

/**
 * Why routing could not name a single (document kind, connection) pair.
 *
 * WRITTEN TODAY (#2100): `'ambiguous-connection-no-primary'` only — the
 * pre-router form of the same question, produced when several `Invoicing`
 * connections are active and `config.invoicing.isPrimary` singles none of them
 * out (#2047). It reaches the order paired with the gate's `'unresolved-routing'`
 * bridge value.
 *
 * DECLARED BUT NEVER WRITTEN (pre-#2170): the other four needed the rule
 * engine that produces them. #2170 ships that engine
 * (`evaluateSalesDocumentRules`) — `'no-matching-rule'`,
 * `'conflicting-rules-equal-priority'`, and `'net-priced-order'` are now
 * reachable through it, alongside two ADDITIONS the mechanism itself required
 * (`'no-configuration-for-country'`, `'threshold-currency-mismatch'`) — see
 * the two entries appended below. Neither is a rename of an ADR-041 value;
 * both are new failure shapes the engine's own fallback ladder and
 * currency-safety rule surface that the ADR's original four-value sketch did
 * not anticipate.
 */
export const SalesDocumentUnresolvedReasonValues = [
  'no-matching-rule',
  'conflicting-rules-equal-priority',
  'ambiguous-connection-no-primary',
  'unsupported-document-kind-on-connection',
  'net-priced-order',
  /**
   * The order's own country carries no rules and no default, AND `★ Rest of
   * world` is either unconfigured too or was not consulted because the
   * order's own country WAS configured but still failed to resolve down a
   * different branch (#2170 fallback-ladder tier 4). Never a silent
   * "assume Poland's rules for everyone" — an operator must configure
   * something, even if that something is just `★ Rest of world`.
   */
  'no-configuration-for-country',
  /**
   * A matched rule's `orderTotalGross` condition references a `thresholdRef`
   * whose `currency` differs from the order's own `totals.currency` (#2170).
   * Never silently converted — the existing FX stamp (ADR-040) is
   * analytics-only and explicitly forbidden as a fiscal-document rate source,
   * so a currency mismatch here is exactly as terminal as `net-priced-order`.
   *
   * NO LONGER PRODUCED since #4437: a mismatch now reads as a plain non-match
   * and the order falls through to the next rule or the default. Kept so rows
   * persisted before that change still render.
   */
  'threshold-currency-mismatch',
  /**
   * Connections capable of issuing exist, but not one of them declares
   * `config.salesDocument.documentKind`, so there was no routing candidate to
   * choose between (#3365).
   *
   * Distinct from `'ambiguous-connection-no-primary'`, which is the opposite
   * shape - SEVERAL candidates and no primary - and whose own docblock in
   * `resolve-sales-document-routing.ts` says a caller holding ZERO eligible
   * connections is expected to short-circuit instead. It short-circuited into
   * silence: `{kind:'none'}` with no persisted reason, so an order carried a
   * destination record and no document, and every operator surface agreed
   * that nothing was wrong.
   *
   * The remedy is one operator action - set the document kind on Settings ->
   * Sales documents - which is why this must reach a badge rather than a log.
   */
  'no-connection-declares-document-kind',
  /**
   * Routing named a connection - through a rule or a country default - that
   * cannot issue the document right now: it is not active (disabled, in an
   * error state, waiting for re-authorisation, archived), it no longer exists,
   * or it no longer has the capability that document kind needs.
   *
   * It exists because a rule's `connectionId` is a PERSISTED value, checked
   * against the connection only when the rule is saved. Nothing re-checks it
   * when the connection is later disabled, removed or loses a capability, so
   * the rule keeps routing orders to it. Before this reason the gate treated
   * that state as unreachable (true of the pre-#2170 resolver, whose pick is
   * always drawn from the active candidate list) and answered `indeterminate`,
   * which leaves the persisted reason untouched: no document, no job, no badge,
   * one log line per order - the silent decline ADR-041 §54 forbids.
   *
   * It is a misconfiguration with a direct remedy - turn the connection back
   * on, or point the rule at another one - so it is counted, unlike
   * `'no-connection-declares-document-kind'`: an install that never configured
   * routing has no rule to point anywhere, so this cannot be what an
   * unconfigured install looks like.
   */
  'routed-connection-unavailable',
  /**
   * Routing named an issuer of ANOTHER sales space (ADR-093), typically through a
   * country default, which can name only one. Issuing would put the wrong
   * seller on the document, so nothing is issued.
   */
  'issuer-of-another-sales-space',
  /** Several sales spaces exist and nobody knows whose the selling account is. */
  'source-without-sales-space',
  /**
   * No rule matched and the country's last row says `hold` (#4507): the
   * operator chose to issue nothing automatically in this country. A choice,
   * not a gap - the remedy, if any, is a rule or a different last row.
   */
  'country-set-to-hold',
  /** "We do not issue documents" was chosen for the selling account (ADR-093). A choice, not a gap. */
  'account-without-documents',
] as const;

export type SalesDocumentUnresolvedReason = (typeof SalesDocumentUnresolvedReasonValues)[number];

/**
 * Why the auto-issue gate issued nothing for an order that otherwise qualifies.
 *
 * WRITTEN TODAY (#2100): `'unresolved-routing'` (paired with the
 * `'ambiguous-connection-no-primary'` routing reason), `'trigger-model-manual'`
 * and `'trigger-model-batched'` — the three reachable non-issuing exits of
 * `AutoIssueTriggerService.onOrderTransition`.
 *
 * ALSO WRITTEN (#2248, ADR-063): `'missing-tax-rate'` — a line carries no tax
 * rate, so no document can state what tax was charged.
 *
 * **It is the first reason for which "this cannot be issued" is literally true.**
 * Every other value means "auto-issue did not happen", and ADR-041 says so
 * explicitly; a manual issue past those is a legitimate operator action. This
 * one is not: issuing anyway means a provider substituting a guessed rate onto
 * a real fiscal document. So it closes the manual paths too — the invoice
 * panel's issue button, the receipt's register button, and bulk issue — which
 * no other reason does.
 *
 * ALSO WRITTEN (#3365): `'line-total-mismatch'` - the order's own lines do not
 * sum to the total it reports, so no document could state an amount without
 * contradicting itself.
 *
 * It exists because the refusal was already correct and already INVISIBLE.
 * `assertLinesSumToTotal` raises `InvalidInvoiceLineError`, which reaches
 * `AutoIssueTriggerService`'s catch and returns `indeterminate` - and
 * `indeterminate` deliberately leaves the persisted reason untouched. The
 * operator got no invoice, no job, no badge and one log line. That reading of
 * `indeterminate` is right for the errors it was written for (a compose or
 * enqueue error that may well not recur), and wrong for this one: the condition
 * is a fact about the order's own numbers and throws identically on every
 * future transition. A permanent condition deserves a permanent, visible
 * reason. Note the distinction from the comment that argues for
 * `indeterminate`: it defends against CLEARING a true reason, and this SETS
 * one.
 *
 * Like `'missing-tax-rate'`, this one means "this cannot be issued as it
 * stands" rather than "auto-issue did not happen" - but unlike it, the remedy
 * is upstream (correct the order, or teach its adapter to report the discount
 * that explains the gap), not a provider configuration change.
 *
 * ALSO WRITTEN (#3934, ADR-083): `'bundle-split-unknown'` - a set sold at a
 * price covering components that carry different tax rates cannot be presented
 * on a document without guessing: a component's catalogue rate is unknown, or
 * none of its price and cost is known to split the paid price by. Nothing is
 * guessed, so the document is held. The remedy is upstream (read the rate or a
 * price for the component in the shop / catalogue); the badge clears on the
 * next transition once it is.
 *
 * ALSO WRITTEN (#3597): `'fraud-review-hold'` - the order waits for a person to
 * decide whether it is genuine, and a document cannot be taken back. Releasing
 * the hold re-runs the order, which clears this and issues the document.
 *
 * DECLARED BUT NEVER WRITTEN, each blocked on a prerequisite ADR-041 names:
 *   - `'missing-required-tax-id'` — needs a buyer tax id on the order contract;
 *     no such field exists on `Order` today.
 *   - `'tax-rate-conflict'`       — and it stays unwritten even after #2245.
 *     A shop-versus-channel disagreement does NOT block (epic F1): the shop
 *     wins, the document issues, and the mismatch is surfaced on its own
 *     projection field with its own resolver. Writing it here would make its
 *     badge unreachable — `invoicingBlockedBadge` suppresses the badge whenever
 *     an invoice exists, and a non-blocking conflict always has one — and would
 *     additionally double-count it inside `salesDocumentBlocked`.
 */
export const SalesDocumentGateBlockReasonValues = [
  'unresolved-routing',
  'missing-required-tax-id',
  'missing-tax-rate',
  'tax-rate-conflict',
  'line-total-mismatch',
  'bundle-split-unknown',
  'fraud-review-hold',
  'trigger-model-manual',
  'trigger-model-batched',
] as const;

export type SalesDocumentGateBlockReason = (typeof SalesDocumentGateBlockReasonValues)[number];

/**
 * One persisted, operator-visible block.
 *
 * `reason` is always a GATE reason. When it is the bridge value
 * `'unresolved-routing'`, `unresolvedReason` carries the routing reason that
 * travelled alongside it (ADR-041 §107) — that pairing is the whole point of
 * keeping two unions instead of collapsing them, and it is what lets a reader
 * answer "policy gap or operator-fixable data gap?" without string-matching.
 *
 * INVARIANT: `unresolvedReason` is present **iff** `reason === 'unresolved-routing'`.
 * The type cannot express that (a discriminated union here would make every
 * consumer narrow before reading a field that is `undefined` in four of five
 * cases), so it is asserted in the spec and honoured at the two construction
 * sites.
 *
 * `detail` is an optional PII-FREE elaboration carrying the ids / counts the
 * reason alone cannot (e.g. "3 invoicing connections, none marked primary"). It
 * reaches an operator screen verbatim, so it must never carry buyer data,
 * provider error text, or any payload field — ids, counts and neutral vocabulary
 * only, matching the PII-safe log envelope the block sits beside.
 */
export interface SalesDocumentBlock {
  readonly reason: SalesDocumentGateBlockReason;
  readonly unresolvedReason?: SalesDocumentUnresolvedReason;
  readonly detail?: string;
  /**
   * The facts `detail` states, as values (#3866), so the frontend can say the
   * same thing in the operator's language. Same PII rule as `detail`: ids,
   * counts and codes only. Absent where there is nothing to parametrise (the
   * `'line-total-mismatch'` detail is the mapper's own sentence).
   */
  readonly params?: SalesDocumentBlockParams;
  /**
   * The connection and kind routing resolved the order to, when the block is
   * about THAT target (#3583). Set for `trigger-model-batched`, where it is
   * what puts the order in that connection's batch queue; absent where routing
   * named no target.
   */
  readonly connectionId?: string;
  /** A `SalesDocumentKind`; typed `string` (its definition) to keep this module import-free. */
  readonly documentKind?: string;
}

/**
 * Why the connection a routing decision names cannot issue the document
 * (`'routed-connection-unavailable'`, #3866).
 */
export const RoutedConnectionStateValues = [
  /** The connection no longer exists. */
  'not-found',
  /** It could not be read back. */
  'unreadable',
  'disabled',
  'error',
  'needs-reauth',
  'archived',
  /** Active, but the capability the document needs is not enabled (`missingCapability`). */
  'missing-capability',
  /** Active and capable on a re-read: it changed while the order was checked. */
  'changed',
] as const;

export type RoutedConnectionState = (typeof RoutedConnectionStateValues)[number];

/** The kind of the eligible pool an ambiguity was found in. */
export const SalesDocumentPoolKindValues = ['invoice', 'fiscal-receipt', 'mixed'] as const;

export type SalesDocumentPoolKind = (typeof SalesDocumentPoolKindValues)[number];

/** The half of a document `'missing-tax-rate'` is about. */
export const MissingTaxRateScopeValues = ['lines', 'shipping'] as const;

export type MissingTaxRateScope = (typeof MissingTaxRateScopeValues)[number];

/**
 * Values behind a block's `detail`. Every field is optional; which ones are
 * set depends on the reason. Persisted as jsonb and coerced on read through
 * {@link readSalesDocumentBlockParams}.
 */
export interface SalesDocumentBlockParams {
  /** `'no-connection-declares-document-kind'`: connections that could issue, none declaring a kind. */
  readonly candidateCount?: number;
  /** `'ambiguous-connection-no-primary'` and the generic unresolved case. */
  readonly eligibleCount?: number;
  /** `'ambiguous-connection-no-primary'`: 0 = none marked primary, more = several. */
  readonly primaryCount?: number;
  readonly poolKind?: SalesDocumentPoolKind;
  readonly connectionId?: string;
  readonly ruleId?: string;
  /** The decided document kind; open-world, so a plain string. */
  readonly documentKind?: string;
  readonly connectionState?: RoutedConnectionState;
  /** Capability name(s) the routed connection lacks, `connectionState: 'missing-capability'`. */
  readonly missingCapabilities?: readonly string[];
  readonly taxRateScope?: MissingTaxRateScope;
  readonly lineCount?: number;
  readonly totalLines?: number;
  /** Internal product id of the first rate-less line (auto-issue gate only). */
  readonly firstLineRef?: string;
}

function includesValue<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

/**
 * Coerce a persisted jsonb value into {@link SalesDocumentBlockParams}: keeps
 * the fields this build knows with the right type, drops anything else, and
 * returns `null` when nothing is left. A row written by another release
 * therefore degrades to "no params" (the frontend falls back to `detail`)
 * rather than reaching the UI as a shape it cannot render.
 */
export function readSalesDocumentBlockParams(value: unknown): SalesDocumentBlockParams | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const count = (key: string): number | undefined => {
    const v = raw[key];
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
  };
  const text = (key: string): string | undefined => {
    const v = raw[key];
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  };
  const capabilities = Array.isArray(raw.missingCapabilities)
    ? raw.missingCapabilities.filter((c): c is string => typeof c === 'string' && c.length > 0)
    : [];
  const params: { -readonly [K in keyof SalesDocumentBlockParams]: SalesDocumentBlockParams[K] } = {
    candidateCount: count('candidateCount'),
    eligibleCount: count('eligibleCount'),
    primaryCount: count('primaryCount'),
    poolKind: includesValue(SalesDocumentPoolKindValues, raw.poolKind) ? raw.poolKind : undefined,
    connectionId: text('connectionId'),
    ruleId: text('ruleId'),
    documentKind: text('documentKind'),
    connectionState: includesValue(RoutedConnectionStateValues, raw.connectionState)
      ? raw.connectionState
      : undefined,
    missingCapabilities: capabilities.length > 0 ? capabilities : undefined,
    taxRateScope: includesValue(MissingTaxRateScopeValues, raw.taxRateScope)
      ? raw.taxRateScope
      : undefined,
    lineCount: count('lineCount'),
    totalLines: count('totalLines'),
    firstLineRef: text('firstLineRef'),
  };
  const kept = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined)
  ) as SalesDocumentBlockParams;
  return Object.keys(kept).length > 0 ? kept : null;
}

/** What the gate enqueued on a `none` outcome (#3583), so a batch run can record it. */
export interface SalesDocumentEnqueued {
  readonly connectionId: string;
  /** A `SalesDocumentKind`, typed `string` for the same import-free reason. */
  readonly documentKind: string;
  readonly idempotencyKey: string;
}

/**
 * What the gate concluded about one order transition, as reported to the caller
 * that owns the persistence.
 *
 * Three arms, because "no block" and "could not tell" must not collapse into the
 * same value — that collapse is how a legitimate reason gets erased:
 *
 * - `none`          — nothing is blocking this order. The caller CLEARS any
 *   persisted reason; this is what makes the record self-heal once an operator
 *   fixes the configuration, and it is the ordinary outcome.
 * - `blocked`       — carries the named reason to persist.
 * - `indeterminate` — the gate could not reach a conclusion (a compose/enqueue
 *   error, which may be permanent). The caller LEAVES THE PERSISTED VALUE ALONE.
 *   Clearing here would delete a true reason and replace it with nothing, which
 *   is precisely the silent decline ADR-041 §54 forbids.
 *
 * `matchedRuleId` (#3186) — present on `none`/`blocked` when a
 * `sales_document_rules` row decided this order's document kind
 * (`SalesDocumentDecision.route.ruleId`), absent otherwise (no rule engine
 * match: a country default, the pre-#2170 single-primary fallback, or no
 * route resolved at all). It is level-triggered exactly like `block` — the
 * caller writes it on EVERY transition, `undefined` included, which is what
 * lets a later rule edit/deletion self-correct the persisted value instead of
 * outliving the decision that produced it. Absent on `indeterminate` because
 * that arm is never persisted at all.
 *
 * `enqueued` / `alreadyDocumented` (#3583) say WHY an outcome is `none`, for a
 * batch run that has to record each order: a job was enqueued, or the order
 * already carries a document so the block was suppressed. Both absent means
 * nothing was due (an `auto-on-*` condition not met yet, or no candidate).
 * Persistence ignores both; they are a report, not state.
 */
export type SalesDocumentBlockOutcome =
  | {
      kind: 'none';
      matchedRuleId?: string;
      enqueued?: SalesDocumentEnqueued;
      alreadyDocumented?: true;
    }
  | { kind: 'blocked'; block: SalesDocumentBlock; matchedRuleId?: string }
  | { kind: 'indeterminate' };

/**
 * Reasons that warrant an install-level alarm — everything except
 * `'trigger-model-manual'`.
 *
 * A manual connection is a deliberate operator choice, so on a manual install
 * EVERY uninvoiced order carries that reason (it is also `parseTriggerModel`'s
 * default for an unconfigured connection). Counting those would put a red
 * "Invoicing blocked 4,312" on a perfectly healthy install and train the
 * operator to ignore the number. The per-order badge still renders manual — it
 * is simply rendered neutral, and never aggregated.
 *
 * Derived from the values array rather than hand-listed, so a reason added to
 * ADR-041's union is attention-worthy by default: opting one out has to be a
 * deliberate edit here.
 */
export const SalesDocumentAttentionReasonValues: readonly SalesDocumentGateBlockReason[] =
  SalesDocumentGateBlockReasonValues.filter(
    // #3583: a batched order is waiting for its scheduled run, a configured
    // workflow exactly like manual, not a fault to alarm on.
    // #3597: an order in fraud review is already counted as held, and the hold is
    // what needs handling; counting its document too would report it twice.
    (reason) =>
      reason !== 'trigger-model-manual' &&
      reason !== 'trigger-model-batched' &&
      reason !== 'fraud-review-hold',
  );

/**
 * Unresolved reasons that are the DEFAULT STATE of an install which never opted
 * into sales-document routing, rather than a misconfiguration of one that did.
 *
 * `'unresolved-routing'` is attention-worthy as a gate reason and must stay so -
 * `'ambiguous-connection-no-primary'` is a real misconfiguration with a real
 * remedy. But it is the gate reason for `'no-connection-declares-document-kind'`
 * too, and that one fires precisely when NO connection declares
 * `config.salesDocument.documentKind` - which #2156 deliberately never
 * back-fills, so it is what every upgraded install looks like until an operator
 * chooses to configure routing.
 *
 * Counting it put a red "Invoicing blocked N" on an install whose operator had
 * simply not turned the feature on, which is the same defect
 * {@link SalesDocumentAttentionReasonValues} already excludes
 * `'trigger-model-manual'` for, and the same one `architecture-overview.md` §14
 * describes as "no error, no candidate". The distinction is not "is there an
 * operator action that fixes it" - there is one for manual too - it is whether
 * the state is what an unconfigured install looks like.
 *
 * The per-order badge and the timeline entry are UNAFFECTED: the reason is still
 * persisted and still rendered, exactly as manual is. Only the install-level
 * count and its filter chip skip it.
 */
export const SalesDocumentUncountedUnresolvedReasonValues: readonly SalesDocumentUnresolvedReason[] =
  ['no-connection-declares-document-kind', 'account-without-documents'];

// Emptiness matters here — a consumer builds a SQL `IN (…)` list from this array
// at class-definition time and `IN ()` is a Postgres syntax error — but the guard
// belongs in the spec, not in this file: `sales-document-reason.types.spec.ts`
// pins the array to its exact expected members, which is strictly stronger than a
// non-empty check and costs nothing at runtime. This module's whole value is
// being an inert, dependency-free leaf, so it carries no top-level side effect.

/** Narrow an untrusted string (a persisted column, a query param) to the union. */
export function isSalesDocumentGateBlockReason(
  value: unknown,
): value is SalesDocumentGateBlockReason {
  return (
    typeof value === 'string' &&
    (SalesDocumentGateBlockReasonValues as readonly string[]).includes(value)
  );
}

/** Narrow an untrusted string (a persisted column, a query param) to the union. */
export function isSalesDocumentUnresolvedReason(
  value: unknown,
): value is SalesDocumentUnresolvedReason {
  return (
    typeof value === 'string' &&
    (SalesDocumentUnresolvedReasonValues as readonly string[]).includes(value)
  );
}
