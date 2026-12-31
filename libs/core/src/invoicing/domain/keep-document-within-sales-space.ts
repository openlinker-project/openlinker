/**
 * Keep a Document Within Its Sales space (ADR-093)
 *
 * A country default names one issuer for the whole install, so it can point at
 * the seller of another sales space. Such a decision becomes a named refusal: a
 * document with the wrong seller cannot be taken back.
 *
 * One rule for the gate that issues and for the screens that say what it will
 * do, so the two cannot disagree.
 *
 * @module libs/core/src/invoicing/domain
 */
import type { SalesSpaceScope, SalesSpaceScopeSubject } from '@openlinker/core/sales-spaces';
import type { SalesDocumentDecision } from '@openlinker/core/sales-documents';

export function keepDocumentWithinSalesSpace(
  decision: SalesDocumentDecision,
  scope: SalesSpaceScope | undefined,
  /** The connection the decision names, when it can be found. */
  issuer: SalesSpaceScopeSubject | undefined
): SalesDocumentDecision {
  if (decision.kind !== 'route' || scope === undefined) return decision;
  if (scope.unassigned) return { kind: 'unresolved', reason: 'source-without-sales-space' };
  return issuer === undefined || scope.allows(issuer)
    ? decision
    : { kind: 'unresolved', reason: 'issuer-of-another-sales-space' };
}
