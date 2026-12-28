/**
 * Firm-Scoped Decisions
 *
 * What the auto-issue gate will really do with a batch of rule decisions, once
 * it has checked whose the order and the issuer are (ADR-093).
 *
 * @module libs/core/src/orders/application/services
 */
import type { IFirmScopeService } from '@openlinker/core/firms';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import { keepDocumentWithinFirm } from '@openlinker/core/invoicing';
import type { SalesDocumentDecision } from '@openlinker/core/sales-documents';

export async function keepDecisionsWithinFirms(
  ports: { readonly firmScope: IFirmScopeService; readonly connections: Pick<ConnectionPort, 'list'> },
  entries: ReadonlyArray<{ readonly sourceConnectionId: string; readonly decision: SalesDocumentDecision }>
): Promise<SalesDocumentDecision[]> {
  if (!entries.some(({ decision }) => decision.kind === 'route')) {
    return entries.map(({ decision }) => decision);
  }
  const [scopes, connections] = await Promise.all([
    ports.firmScope.forConnections(entries.map(({ sourceConnectionId }) => sourceConnectionId)),
    ports.connections.list(),
  ]);
  const byId = new Map(connections.map((connection) => [connection.id, connection]));
  return entries.map(({ sourceConnectionId, decision }) =>
    keepDocumentWithinFirm(
      decision,
      scopes.get(sourceConnectionId),
      decision.kind === 'route' ? byId.get(decision.connectionId) : undefined
    )
  );
}
