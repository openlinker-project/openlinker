/**
 * Sales-Document Rule Write Types (#2170)
 *
 * Application-layer input shapes for creating/replacing rows in the three
 * `sales-documents` persistence tables. Kept separate from the read-side
 * `*-order-facts.types.ts` shapes (the evaluator's own reduced input) — these
 * are what a write-path caller (the API-layer service, a starter-template
 * adopt flow) supplies.
 *
 * @module libs/core/src/sales-documents/domain/types
 */
import type { SalesDocumentCondition, SalesDocumentThresholdComparisonOp } from './sales-document-condition.types';

/**
 * A rule's lifecycle (#4488). A `draft` never routes and never collides - it is
 * how an operator saves a rule that would collide today and enables it once the
 * rival is gone. Existing rows became `active` in the migration that added it.
 */
export const SalesDocumentRuleStatusValues = ['draft', 'active'] as const;
export type SalesDocumentRuleStatus = (typeof SalesDocumentRuleStatusValues)[number];

export function isSalesDocumentRuleStatus(value: unknown): value is SalesDocumentRuleStatus {
  return typeof value === 'string' && (SalesDocumentRuleStatusValues as readonly string[]).includes(value);
}

export interface SalesDocumentRuleInput {
  readonly country: string;
  readonly conditions: readonly SalesDocumentCondition[];
  readonly documentKind: string;
  readonly connectionId: string;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
  readonly provenance: string | null;
  /** Absent means `active`, the pre-#4488 behaviour. */
  readonly status?: SalesDocumentRuleStatus;
}

/**
 * An edit of a saved rule (#4488). Every field is optional; an absent field
 * keeps the stored value. `country` is deliberately not editable - a rule that
 * moves market is a different rule.
 */
export interface SalesDocumentRuleUpdateInput {
  readonly conditions?: readonly SalesDocumentCondition[];
  readonly documentKind?: string;
  readonly connectionId?: string;
  readonly effectiveFrom?: Date;
  readonly effectiveTo?: Date | null;
  readonly status?: SalesDocumentRuleStatus;
}

/** The persisted fields an edit writes, after the service validated and normalised them. */
export interface SalesDocumentRuleWrite {
  readonly conditions: readonly SalesDocumentCondition[];
  readonly conditionsHash: string;
  readonly documentKind: string;
  readonly connectionId: string;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
  readonly status: SalesDocumentRuleStatus;
}

/**
 * What a country's last row does when no rule matched (#4507).
 *
 * - `document` routes to the row's own kind and connection, as before #4507.
 * - `inherit` falls through to `★ Rest of world`, which is also what a
 *   country with NO row does, so adding a rule never changes the last row.
 * - `hold` holds the order on purpose (`country-set-to-hold`).
 */
export const SalesDocumentCountryDefaultModeValues = ['document', 'inherit', 'hold'] as const;
export type SalesDocumentCountryDefaultMode = (typeof SalesDocumentCountryDefaultModeValues)[number];

export interface SalesDocumentCountryDefaultInput {
  readonly country: string;
  /** Absent reads `document`, the only mode before #4507. */
  readonly mode?: SalesDocumentCountryDefaultMode;
  /** Required for `document`, absent or null for `inherit` and `hold`. */
  readonly documentKind?: string | null;
  readonly connectionId?: string | null;
}

export interface SalesDocumentThresholdInput {
  readonly ref: string;
  readonly amount: number;
  readonly currency: string;
  readonly comparisonOp: SalesDocumentThresholdComparisonOp;
  readonly versionEffectiveFrom: Date;
  readonly versionEffectiveTo: Date | null;
}

/**
 * The draft a composer is about to save, asked about BEFORE it is written
 * (#3190) - so a read-shaped input among write types, deliberately: it is the
 * same draft `SalesDocumentRuleInput` carries, minus the fields the question
 * does not depend on, and keeping the two beside each other is what stops them
 * drifting apart.
 *
 * `conditions` is `unknown[]` rather than the narrowed array, because the
 * detector reports an entry it cannot read as `unreadable-condition` - one of
 * its three outcomes - and narrowing here would drop that entry and turn
 * "could not decide" into a clean answer about a rule the operator did not
 * write.
 */
export interface SalesDocumentRuleOverlapCheckInput {
  readonly country: string;
  readonly conditions: readonly unknown[];
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
  /**
   * Set when editing, so a rule is never reported as colliding with itself.
   *
   * The composer's edit flow (#4488, `PATCH rules/:id`) supplies it.
   */
  readonly excludeRuleId?: string;
}
