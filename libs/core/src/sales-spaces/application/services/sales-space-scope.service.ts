/**
 * Sales space Scope Service
 *
 * @module libs/core/src/sales-spaces/application/services
 * @implements {ISalesSpaceScopeService}
 */
import { ConnectionsOfDifferentSalesSpacesError } from '../../domain/exceptions/sales-space.exceptions';
import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionNotFoundException,
  type Connection,
  ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import { SalesSpaceRepositoryPort } from '../../domain/ports/sales-space-repository.port';
import { SalesSpaceScope } from '../../domain/types/sales-space-scope';
import { SALES_SPACE_REPOSITORY_TOKEN } from '../../sales-spaces.tokens';
import type { ISalesSpaceScopeService } from './sales-space-scope.service.interface';

@Injectable()
export class SalesSpaceScopeService implements ISalesSpaceScopeService {
  constructor(
    @Inject(SALES_SPACE_REPOSITORY_TOKEN)
    private readonly salesSpaces: SalesSpaceRepositoryPort,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort
  ) {}

  async forConnection(connectionId: string): Promise<SalesSpaceScope> {
    return (await this.forConnections([connectionId])).get(connectionId)!;
  }

  async forConnections(connectionIds: readonly string[]): Promise<ReadonlyMap<string, SalesSpaceScope>> {
    const ids = [...new Set(connectionIds)];
    const [salesSpaces, sources] = await Promise.all([
      this.salesSpaces.list(),
      this.findConnections(ids),
    ]);
    const severalSalesSpaces = salesSpaces.length > 1;
    const shares = severalSalesSpaces ? await this.salesSpaces.listShares() : [];
    return new Map(
      ids.map((id, index) => {
        const source = sources[index];
        const shared = shares.filter(({ salesSpaceId }) => salesSpaceId === source?.salesSpaceId);
        return [
          id,
          new SalesSpaceScope(source, severalSalesSpaces, new Set(shared.map(({ connectionId }) => connectionId))),
        ];
      })
    );
  }

  /** One read, however many are asked for. */
  private async findConnections(ids: readonly string[]): Promise<Array<Connection | null>> {
    if (ids.length < 2) return Promise.all(ids.map((id) => this.findConnection(id)));
    const found = new Map<string, Connection>();
    // An archived account still has orders, and is listed only on request.
    for (const filters of [undefined, { status: 'archived' as const }]) {
      if (ids.every((id) => found.has(id))) break;
      for (const connection of await this.connections.list(filters)) found.set(connection.id, connection);
    }
    return ids.map((id) => found.get(id) ?? null);
  }

  async assertMayWorkTogether(sourceConnectionId: string, otherConnectionId: string): Promise<void> {
    const scope = await this.forConnection(sourceConnectionId);
    const other = await this.findConnection(otherConnectionId);
    // A missing connection is the caller's own, better worded, error.
    if (!other || scope.allows(other)) return;
    throw new ConnectionsOfDifferentSalesSpacesError(
      scope.source ?? { id: sourceConnectionId, name: sourceConnectionId },
      other
    );
  }

  private async findConnection(connectionId: string): Promise<Connection | null> {
    try {
      return await this.connections.get(connectionId);
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) return null;
      throw error;
    }
  }
}
