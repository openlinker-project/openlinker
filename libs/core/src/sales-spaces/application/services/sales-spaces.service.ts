/**
 * Sales spaces Service
 *
 * Sales spaces, who owns a connection, and which carrier contracts are shared
 * (ADR-093).
 *
 * @module libs/core/src/sales-spaces/application/services
 * @implements {ISalesSpacesService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  type Connection,
  type ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { SalesSpace } from '../../domain/entities/sales-space.entity';
import {
  ConnectionNotShareableError,
  SalesSpaceInUseError,
  SalesSpaceNotFoundError,
  InstallWideConnectionError,
  InvalidSalesSpaceNameError,
} from '../../domain/exceptions/sales-space.exceptions';
import { SalesSpaceRepositoryPort } from '../../domain/ports/sales-space-repository.port';
import type {
  ConnectionSalesSpaceShare,
  SalesSpaceCreateInput,
  SalesSpaceUpdateInput,
} from '../../domain/types/sales-space.types';
import {
  SALES_SPACE_NAME_MAX_LENGTH,
  INSTALL_WIDE_PLATFORM_TYPE,
} from '../../domain/types/sales-space.types';
import { SALES_SPACE_REPOSITORY_TOKEN } from '../../sales-spaces.tokens';
import type { ISalesSpacesService } from './sales-spaces.service.interface';

@Injectable()
export class SalesSpacesService implements ISalesSpacesService {
  private readonly logger = new Logger(SalesSpacesService.name);

  constructor(
    @Inject(SALES_SPACE_REPOSITORY_TOKEN)
    private readonly salesSpaces: SalesSpaceRepositoryPort,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort
  ) {}

  list(): Promise<SalesSpace[]> {
    return this.salesSpaces.list();
  }

  async get(salesSpaceId: string): Promise<SalesSpace> {
    const salesSpace = await this.salesSpaces.findById(salesSpaceId);
    if (!salesSpace) throw new SalesSpaceNotFoundError(salesSpaceId);
    return salesSpace;
  }

  async create(input: SalesSpaceCreateInput): Promise<SalesSpace> {
    return this.salesSpaces.insert({ ...input, name: this.readName(input.name) });
  }

  async update(salesSpaceId: string, input: SalesSpaceUpdateInput): Promise<SalesSpace> {
    const stored = await this.get(salesSpaceId);
    // A tab that was open during a login saves a plan without the connection the
    // login made. Taking it as it is would ask for the same account again.
    const made = new Map(stored.setupPlan?.items.map((item) => [item.id, item.connectionId]));
    return this.salesSpaces.update(salesSpaceId, {
      ...input,
      ...(input.name === undefined ? {} : { name: this.readName(input.name) }),
      ...(input.setupPlan
        ? {
            setupPlan: {
              ...input.setupPlan,
              items: input.setupPlan.items.map((item) => {
                const connectionId = item.connectionId ?? made.get(item.id);
                return connectionId === undefined ? item : { ...item, connectionId };
              }),
            },
          }
        : {}),
    });
  }

  async delete(salesSpaceId: string): Promise<void> {
    await this.get(salesSpaceId);
    const [live, archived, shares] = await Promise.all([
      this.connections.list(),
      this.connections.list({ status: 'archived' }),
      this.salesSpaces.listShares(),
    ]);
    if (
      [...live, ...archived].some((connection) => connection.salesSpaceId === salesSpaceId) ||
      shares.some((share) => share.salesSpaceId === salesSpaceId)
    ) {
      throw new SalesSpaceInUseError(salesSpaceId);
    }
    await this.salesSpaces.delete(salesSpaceId);
  }

  async assignConnection(connectionId: string, salesSpaceId: string): Promise<Connection> {
    const [connection] = await Promise.all([
      this.connections.get(connectionId),
      this.get(salesSpaceId),
    ]);
    if (connection.platformType === INSTALL_WIDE_PLATFORM_TYPE) {
      throw new InstallWideConnectionError(connectionId);
    }
    if (connection.salesSpaceId === salesSpaceId) return connection;
    const assigned = await this.connections.update(connectionId, { salesSpaceId });
    // The owner needs no share of its own contract.
    await this.salesSpaces.removeShare({ connectionId, salesSpaceId });
    this.logger.log(`Connection ${connectionId} assigned to sales space ${salesSpaceId}`);
    return assigned;
  }

  listShares(): Promise<ConnectionSalesSpaceShare[]> {
    return this.salesSpaces.listShares();
  }

  async shareConnection(connectionId: string, salesSpaceId: string): Promise<void> {
    const [connection] = await Promise.all([
      this.connections.get(connectionId),
      this.get(salesSpaceId),
    ]);
    // A marketplace that also sells labels brings orders, and those have one owner.
    if (
      !connection.enabledCapabilities.includes('ShippingProviderManager') ||
      connection.enabledCapabilities.includes('OrderSource')
    ) {
      throw new ConnectionNotShareableError(connectionId, connection.name);
    }
    if (connection.salesSpaceId === salesSpaceId) return;
    await this.salesSpaces.addShare({ connectionId, salesSpaceId });
  }

  unshareConnection(connectionId: string, salesSpaceId: string): Promise<void> {
    return this.salesSpaces.removeShare({ connectionId, salesSpaceId });
  }

  async resolveSalesSpaceForNewConnection({
    platformType,
    salesSpaceId,
  }: {
    readonly platformType: string;
    readonly salesSpaceId?: string;
  }): Promise<string | null> {
    if (platformType === INSTALL_WIDE_PLATFORM_TYPE) return null;
    if (salesSpaceId !== undefined) return (await this.get(salesSpaceId)).id;
    const salesSpaces = await this.salesSpaces.list();
    if (salesSpaces.length === 0) return (await this.salesSpaces.getOrCreateDefault()).id;
    if (salesSpaces.length === 1) return salesSpaces[0].id;
    this.logger.warn(
      `A new ${platformType} connection names no sales space and there are ${salesSpaces.length}; it stays unassigned`
    );
    return null;
  }

  completeSetupItem(salesSpaceId: string, itemId: string, connectionId: string): Promise<void> {
    return this.salesSpaces.completeSetupItem(salesSpaceId, itemId, connectionId);
  }

  private readName(raw: string): string {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (name.length === 0 || name.length > SALES_SPACE_NAME_MAX_LENGTH)
      throw new InvalidSalesSpaceNameError();
    return name;
  }
}
