/**
 * Sales-document rule re-evaluation (#4488)
 *
 * A rule decides an order on its transition. An order already waiting for a
 * document is not re-decided by a configuration saved after it arrived, and a
 * paid order has no transition left - so every write that can change a
 * decision re-runs the gate for the waiting orders it affects, and the
 * composer previews how many orders a rule would route before the operator
 * saves.
 *
 * "Waiting" is the order check's definition (no invoice or fiscal record that
 * blocks issuance, not cancelled), over orders placed in the last
 * {@link SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS} days, in the delivery country
 * the engine routes on. The preview counts the waiting orders whose batched
 * decision names the draft; the job's `matched` counts the same set for the
 * saved rule, so the two agree.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type {
  SalesDocumentCountryDefault,
  SalesDocumentRule,
  SalesDocumentRulePreviewCandidate,
  SalesDocumentRuleSetCandidate,
  SalesDocumentUnresolvedReason,
} from '@openlinker/core/sales-documents';

/** How far back a rule reaches into orders already waiting (product decision, epic #4437). */
export const SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS = 30;

/** Orders read per keyset page. */
export const SALES_DOCUMENT_REEVALUATION_PAGE_SIZE = 200;

/** The preview stops counting here and reports `capped`. */
export const SALES_DOCUMENT_RULE_PREVIEW_CAP = 500;

/** The preview stops reading here (rows examined, not matched) and reports `capped`. */
export const SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP = 5000;

/** How many order ids the preview returns as examples. */
export const SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE = 5;

export interface SalesDocumentRulePreview {
  /** Waiting orders the draft would route; a lower bound when `capped`. */
  readonly count: number;
  readonly capped: boolean;
  /** Up to five of them, oldest first. */
  readonly sample: readonly string[];
}

/**
 * One outcome of a candidate-set preview (#4507): a document of one kind, or
 * a hold for one unresolved reason (`conflicting-rules-equal-priority` is
 * "two rules matched", `country-set-to-hold` the last row's choice, and
 * `no-matching-rule` / `no-configuration-for-country` "nothing set").
 */
export interface SalesDocumentRuleSetPreviewOutcome {
  readonly outcome: 'document' | 'held';
  /** Set for `document`; null for a self-routing destination and for `held`. */
  readonly documentKind: string | null;
  /** Set for `held`, null for `document`. */
  readonly reason: SalesDocumentUnresolvedReason | null;
  readonly count: number;
  /** Up to five order ids, oldest first. */
  readonly sample: readonly string[];
}

export interface SalesDocumentRuleSetPreview {
  /** Waiting orders decided; a lower bound when `capped`. */
  readonly total: number;
  readonly capped: boolean;
  /** Documents first (by kind), then holds (by reason); an outcome with no order is left out. */
  readonly outcomes: readonly SalesDocumentRuleSetPreviewOutcome[];
}

export interface SalesDocumentRuleReevaluationResult {
  /** Waiting orders read in the window. */
  readonly examined: number;
  /** Of those, the ones the rule now routes - each re-run through the gate. Always 0 for a country pass. */
  readonly matched: number;
  /** Other orders whose decision changed (a held one included) - each re-run through the gate. */
  readonly redecided: number;
  /** Re-run orders the gate could not decide; they stay as they were. */
  readonly indeterminate: number;
}

export interface RequeueRetiredUnresolvedResult {
  readonly evaluated: number;
  readonly indeterminate: number;
}

export interface ISalesDocumentRuleReevaluationService {
  /** How many waiting orders `candidate` would route. Persists nothing. */
  previewRule(candidate: SalesDocumentRulePreviewCandidate, now?: Date): Promise<SalesDocumentRulePreview>;

  /**
   * What every waiting order of `candidate.country` would get under its
   * active rules plus the candidate set (#4507): counts per outcome with up to
   * five samples each. Same window and same read caps as {@link previewRule};
   * persists nothing.
   */
  previewRuleSet(candidate: SalesDocumentRuleSetCandidate, now?: Date): Promise<SalesDocumentRuleSetPreview>;

  /**
   * Enqueue `invoicing.salesDocumentRules.reevaluate` after a rule write. An
   * active rule is re-evaluated by id, keyed `sd-reeval:{ruleId}:{updatedAt}`
   * so one save re-evaluates once however often it is requested. A rule that
   * is a draft after the write enqueues a country pass when it WAS active
   * (`wasActive`: it stopped routing), keyed
   * `sd-reeval:disabled:{ruleId}:{updatedAt}`, and nothing otherwise.
   */
  requestRuleReevaluation(rule: SalesDocumentRule, options?: { wasActive?: boolean }): Promise<void>;

  /**
   * Enqueue a country pass for a rule that was just deleted, keyed
   * `sd-reeval:deleted:{ruleId}`. A deleted draft routed nothing: no job.
   */
  requestDeletedRuleReevaluation(rule: SalesDocumentRule): Promise<void>;

  /**
   * Enqueue a country pass after a country default (`'*'` included) was set
   * or deleted, keyed `sd-reeval:default:{country}:{documentKind}:{updatedAt}`
   * or `sd-reeval:default-deleted:{defaultId}`.
   */
  requestCountryDefaultReevaluation(
    countryDefault: SalesDocumentCountryDefault,
    change: 'set' | 'deleted',
  ): Promise<void>;

  /**
   * Enqueue a pass over every country after an account's issuers were chosen
   * (ADR-093). Only the orders whose decision changed are re-run.
   */
  requestAccountReevaluation(connectionId: string): Promise<void>;

  /**
   * Re-decide the waiting orders the rule covers (the job's body): the ones
   * it now routes, and any other whose decision changed (an order it used to
   * route included). A missing or draft rule re-evaluates nothing. Issuing is
   * still the gate's: only a connection whose trigger model issues on its own
   * issues here.
   */
  reevaluateRule(ruleId: string, now?: Date): Promise<SalesDocumentRuleReevaluationResult>;

  /**
   * Re-decide every waiting order of `country` (`'*'` = every country) whose
   * decision under the current rules is not provably the one persisted - a
   * held order (two overlapping rules, no configuration for the country)
   * included. The job's body for a country pass.
   */
  reevaluateCountry(country: string, now?: Date): Promise<SalesDocumentRuleReevaluationResult>;

  /**
   * Re-decide, a bounded slice per call, the orders held under an unresolved
   * reason the engine no longer produces (`threshold-currency-mismatch`, gone
   * with #4437: an amount in another currency is now simply "not met"). Such
   * an order is never re-decided otherwise - a paid held order has no
   * transition left. A re-decided order leaves the reason, so the backlog
   * drains to empty and the call becomes a single empty read. One page per
   * call, resuming after the last order the previous call read, so an order
   * that cannot be decided is passed over rather than read first for ever.
   */
  requeueRetiredUnresolvedReasons(): Promise<RequeueRetiredUnresolvedResult>;
}
