/**
 * Sales space-Scoped Decisions
 *
 * What the auto-issue gate will really do with a batch of rule decisions, once
 * it has checked whose the order and the issuer are (ADR-093).
 *
 * @module libs/core/src/orders/application/services
 */
import type { ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import { keepDocumentWithinSalesSpace, withAccountIssuers } from '@openlinker/core/invoicing';
import type { SalesDocumentDecision, SalesDocumentOrderFacts } from '@openlinker/core/sales-documents';

/** Order facts with the choice of issuer made for each selling account, as the gate reads them. */
export async function withChosenIssuers(
  salesSpaceScope: ISalesSpaceScopeService,
  entries: ReadonlyArray<{ readonly sourceConnectionId: string; readonly facts: SalesDocumentOrderFacts }>
): Promise<SalesDocumentOrderFacts[]> {
  if (entries.length === 0) return [];
  const scopes = await salesSpaceScope.forConnections(entries.map((entry) => entry.sourceConnectionId));
  return entries.map(({ sourceConnectionId, facts }) =>
    withAccountIssuers(facts, scopes.get(sourceConnectionId))
  );
}

export async function keepDecisionsWithinSalesSpaces(
  ports: { readonly salesSpaceScope: ISalesSpaceScopeService; readonly connections: Pick<ConnectionPort, 'list'> },
  entries: ReadonlyArray<{ readonly sourceConnectionId: string; readonly decision: SalesDocumentDecision }>
): Promise<SalesDocumentDecision[]> {
  if (!entries.some(({ decision }) => decision.kind === 'route')) {
    return entries.map(({ decision }) => decision);
  }
  const [scopes, connections] = await Promise.all([
    ports.salesSpaceScope.forConnections(entries.map(({ sourceConnectionId }) => sourceConnectionId)),
    ports.connections.list(),
  ]);
  const byId = new Map(connections.map((connection) => [connection.id, connection]));
  return entries.map(({ sourceConnectionId, decision }) =>
    keepDocumentWithinSalesSpace(
      decision,
      scopes.get(sourceConnectionId),
      decision.kind === 'route' ? byId.get(decision.connectionId) : undefined
    )
  );
}
