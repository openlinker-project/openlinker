/**
 * Firm Scope Service
 *
 * @module libs/core/src/firms/application/services
 * @implements {IFirmScopeService}
 */
import { ConnectionsOfDifferentFirmsError } from '../../domain/exceptions/firm.exceptions';
import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionNotFoundException,
  type Connection,
  ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import { FirmRepositoryPort } from '../../domain/ports/firm-repository.port';
import { FirmScope } from '../../domain/types/firm-scope';
import { FIRM_REPOSITORY_TOKEN } from '../../firms.tokens';
import type { IFirmScopeService } from './firm-scope.service.interface';

@Injectable()
export class FirmScopeService implements IFirmScopeService {
  constructor(
    @Inject(FIRM_REPOSITORY_TOKEN)
    private readonly firms: FirmRepositoryPort,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort
  ) {}

  async forConnection(connectionId: string): Promise<FirmScope> {
    return (await this.forConnections([connectionId])).get(connectionId)!;
  }

  async forConnections(connectionIds: readonly string[]): Promise<ReadonlyMap<string, FirmScope>> {
    const ids = [...new Set(connectionIds)];
    const [firms, sources] = await Promise.all([
      this.firms.list(),
      this.findConnections(ids),
    ]);
    const severalFirms = firms.length > 1;
    const shares = severalFirms ? await this.firms.listShares() : [];
    return new Map(
      ids.map((id, index) => {
        const source = sources[index];
        const shared = shares.filter(({ firmId }) => firmId === source?.firmId);
        return [
          id,
          new FirmScope(source, severalFirms, new Set(shared.map(({ connectionId }) => connectionId))),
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
    throw new ConnectionsOfDifferentFirmsError(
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
