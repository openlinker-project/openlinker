/**
 * Sales-document rule re-evaluation (#4488)
 *
 * A rule decides an order on its transition. An order already waiting for a
 * document is not re-decided by a rule saved after it arrived - so enabling or
 * editing a rule re-runs the gate for the waiting orders it now covers, and the
 * composer previews how many that is before the operator saves.
 *
 * Both answer the same selection: orders without a sales document placed in
 * the last {@link SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS} days (and not before
 * the rule's `effectiveFrom`), in the rule's country, whose batched routing
 * decision names the rule. So the count the preview shows is the count the job
 * re-evaluates.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type {
  SalesDocumentRule,
  SalesDocumentRulePreviewCandidate,
} from '@openlinker/core/sales-documents';

/** How far back a rule reaches into orders already waiting (product decision, epic #4437). */
export const SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS = 30;

/** Orders read per keyset page. */
export const SALES_DOCUMENT_REEVALUATION_PAGE_SIZE = 200;

/** The preview stops counting here and reports `capped`. */
export const SALES_DOCUMENT_RULE_PREVIEW_CAP = 500;

/** How many order ids the preview returns as examples. */
export const SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE = 5;

export interface SalesDocumentRulePreview {
  /** Waiting orders the draft would route; a lower bound when `capped`. */
  readonly count: number;
  readonly capped: boolean;
  /** Up to five of them, oldest first. */
  readonly sample: readonly string[];
}

export interface SalesDocumentRuleReevaluationResult {
  /** Waiting orders read in the window. */
  readonly examined: number;
  /** Of those, the ones the rule now routes - each re-run through the gate. */
  readonly matched: number;
  /** Matched orders the gate could not decide; they stay as they were. */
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
   * Enqueue `invoicing.salesDocumentRules.reevaluate` for a rule that is
   * active after a write. Keyed `sd-reeval:{ruleId}:{updatedAt}`, so one save
   * re-evaluates once however often it is requested. A draft enqueues nothing.
   */
  requestRuleReevaluation(rule: SalesDocumentRule): Promise<void>;

  /**
   * Re-decide the waiting orders the rule covers (the job's body). A missing
   * or draft rule re-evaluates nothing. Issuing is still the gate's: only a
   * connection whose trigger model issues on its own issues here.
   */
  reevaluateRule(ruleId: string, now?: Date): Promise<SalesDocumentRuleReevaluationResult>;

  /**
   * Re-decide, a bounded slice per call, the orders held under an unresolved
   * reason the engine no longer produces (`threshold-currency-mismatch`, gone
   * with #4437: an amount in another currency is now simply "not met"). Such
   * an order is never re-decided otherwise - a paid held order has no
   * transition left. A re-decided order leaves the reason, so the backlog
   * drains to empty and the call becomes a single empty read.
   */
  requeueRetiredUnresolvedReasons(): Promise<RequeueRetiredUnresolvedResult>;
}
