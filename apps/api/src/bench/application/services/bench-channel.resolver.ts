/**
 * Bench Channel Resolver (#4367)
 *
 * Answers "which sales channel did this order come from" for the queue row and
 * the order header: the order's SOURCE connection, as `{ connectionId, name,
 * platformType }`.
 *
 * ## One read per page
 *
 * `resolveMany` makes a single `IConnectionService.list()` call for the whole
 * page and looks every id up in memory - never one `get` per row. Connections
 * are a small, operator-authored set, so listing them all is cheaper than a
 * per-row read and cannot grow with the page.
 *
 * ## It never fails the read
 *
 * A channel is a presentation fact. A connection that has been deleted resolves
 * to `null` (the surface shows no chip rather than a stale one), and a read
 * that throws degrades the whole page to `null` channels rather than blanking
 * a queue a packer is working from.
 *
 * @module apps/api/src/bench/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import { SALES_SPACES_SERVICE_TOKEN, type ISalesSpacesService } from '@openlinker/core/sales-spaces';
import { Logger } from '@openlinker/shared/logging';

import {
  CONNECTION_SERVICE_TOKEN,
  type IConnectionService,
} from '../../../integrations/application/interfaces/connection.service.interface';
import type { BenchChannelView } from '../types/bench-channel.types';

@Injectable()
export class BenchChannelResolver {
  private readonly logger = new Logger(BenchChannelResolver.name);

  constructor(
    @Inject(CONNECTION_SERVICE_TOKEN)
    private readonly connections: IConnectionService,
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService
  ) {}

  async resolveMany(
    connectionIds: readonly string[]
  ): Promise<ReadonlyMap<string, BenchChannelView>> {
    const wanted = new Set(connectionIds);
    if (wanted.size === 0) return new Map();
    try {
      const [all, salesSpaces] = await Promise.all([
        this.connections.list(),
        this.salesSpaces.list(),
      ]);
      const salesSpaceOf = new Map(
        (salesSpaces.length > 1 ? salesSpaces : []).map(({ id, name, color }) => [
          id,
          { id, name, color },
        ])
      );
      const result = new Map<string, BenchChannelView>();
      for (const connection of all) {
        if (!wanted.has(connection.id)) continue;
        result.set(connection.id, {
          connectionId: connection.id,
          name: connection.name,
          platformType: connection.platformType,
          salesSpace: salesSpaceOf.get(connection.salesSpaceId ?? '') ?? null,
        });
      }
      return result;
    } catch (error) {
      this.logger.warn(
        `Could not read connections for the bench channel chips; rows show no channel: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return new Map();
    }
  }

  async resolveOne(connectionId: string | null): Promise<BenchChannelView | null> {
    if (connectionId === null) return null;
    const found = await this.resolveMany([connectionId]);
    return found.get(connectionId) ?? null;
  }
}
