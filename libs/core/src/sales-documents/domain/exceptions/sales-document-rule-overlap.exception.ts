/**
 * Sales-Document Rule Overlap Exception (#4488)
 *
 * Raised when a rule would become `active` while it can match the same order
 * as another active rule. The engine has no priorities, so two active rules
 * matching one order hold it; the operator keeps the rule as a draft until
 * the rivals named here are edited, disabled or removed.
 *
 * @module libs/core/src/sales-documents/domain/exceptions
 */
export class SalesDocumentRuleOverlapException extends Error {
  /** `ruleId` is `null` for a rule refused at create, which has no id yet. */
  constructor(
    public readonly ruleId: string | null,
    public readonly overlapsWith: readonly string[],
  ) {
    super(
      `${ruleId === null ? 'This rule' : `Rule '${ruleId}'`} can match the same orders as active rule(s) ${overlapsWith
        .map((id) => `'${id}'`)
        .join(', ')}. Keep it as a draft until they no longer collide.`,
    );
    this.name = 'SalesDocumentRuleOverlapException';
    Error.captureStackTrace(this, this.constructor);
  }
}
