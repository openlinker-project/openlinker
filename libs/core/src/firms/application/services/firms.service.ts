/**
 * Firms Service
 *
 * Firms, who owns a connection, and which carrier contracts are shared
 * (ADR-093).
 *
 * @module libs/core/src/firms/application/services
 * @implements {IFirmsService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  type Connection,
  type ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { Firm } from '../../domain/entities/firm.entity';
import {
  ConnectionNotShareableError,
  FirmInUseError,
  FirmNotFoundError,
  InstallWideConnectionError,
  InvalidFirmNameError,
} from '../../domain/exceptions/firm.exceptions';
import { FirmRepositoryPort } from '../../domain/ports/firm-repository.port';
import type {
  ConnectionFirmShare,
  FirmCreateInput,
  FirmUpdateInput,
} from '../../domain/types/firm.types';
import { FIRM_NAME_MAX_LENGTH, INSTALL_WIDE_PLATFORM_TYPE } from '../../domain/types/firm.types';
import { FIRM_REPOSITORY_TOKEN } from '../../firms.tokens';
import type { IFirmsService } from './firms.service.interface';

@Injectable()
export class FirmsService implements IFirmsService {
  private readonly logger = new Logger(FirmsService.name);

  constructor(
    @Inject(FIRM_REPOSITORY_TOKEN)
    private readonly firms: FirmRepositoryPort,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort
  ) {}

  list(): Promise<Firm[]> {
    return this.firms.list();
  }

  async get(firmId: string): Promise<Firm> {
    const firm = await this.firms.findById(firmId);
    if (!firm) throw new FirmNotFoundError(firmId);
    return firm;
  }

  async create(input: FirmCreateInput): Promise<Firm> {
    return this.firms.insert({ ...input, name: this.readName(input.name) });
  }

  async update(firmId: string, input: FirmUpdateInput): Promise<Firm> {
    const stored = await this.get(firmId);
    // A tab that was open during a login saves a plan without the connection the
    // login made. Taking it as it is would ask for the same account again.
    const made = new Map(stored.setupPlan?.items.map((item) => [item.id, item.connectionId]));
    return this.firms.update(firmId, {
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

  async delete(firmId: string): Promise<void> {
    await this.get(firmId);
    const [live, archived, shares] = await Promise.all([
      this.connections.list(),
      this.connections.list({ status: 'archived' }),
      this.firms.listShares(),
    ]);
    if (
      [...live, ...archived].some((connection) => connection.firmId === firmId) ||
      shares.some((share) => share.firmId === firmId)
    ) {
      throw new FirmInUseError(firmId);
    }
    await this.firms.delete(firmId);
  }

  async assignConnection(connectionId: string, firmId: string): Promise<Connection> {
    const [connection] = await Promise.all([this.connections.get(connectionId), this.get(firmId)]);
    if (connection.platformType === INSTALL_WIDE_PLATFORM_TYPE) {
      throw new InstallWideConnectionError(connectionId);
    }
    if (connection.firmId === firmId) return connection;
    const assigned = await this.connections.update(connectionId, { firmId });
    // The owner needs no share of its own contract.
    await this.firms.removeShare({ connectionId, firmId });
    this.logger.log(`Connection ${connectionId} assigned to firm ${firmId}`);
    return assigned;
  }

  listShares(): Promise<ConnectionFirmShare[]> {
    return this.firms.listShares();
  }

  async shareConnection(connectionId: string, firmId: string): Promise<void> {
    const [connection] = await Promise.all([this.connections.get(connectionId), this.get(firmId)]);
    // A marketplace that also sells labels brings orders, and those have one owner.
    if (
      !connection.enabledCapabilities.includes('ShippingProviderManager') ||
      connection.enabledCapabilities.includes('OrderSource')
    ) {
      throw new ConnectionNotShareableError(connectionId, connection.name);
    }
    if (connection.firmId === firmId) return;
    await this.firms.addShare({ connectionId, firmId });
  }

  unshareConnection(connectionId: string, firmId: string): Promise<void> {
    return this.firms.removeShare({ connectionId, firmId });
  }

  async resolveFirmForNewConnection({
    platformType,
    firmId,
  }: {
    readonly platformType: string;
    readonly firmId?: string;
  }): Promise<string | null> {
    if (platformType === INSTALL_WIDE_PLATFORM_TYPE) return null;
    if (firmId !== undefined) return (await this.get(firmId)).id;
    const firms = await this.firms.list();
    if (firms.length === 0) return (await this.firms.getOrCreateDefault()).id;
    if (firms.length === 1) return firms[0].id;
    this.logger.warn(
      `A new ${platformType} connection names no firm and there are ${firms.length}; it stays unassigned`
    );
    return null;
  }

  completeSetupItem(firmId: string, itemId: string, connectionId: string): Promise<void> {
    return this.firms.completeSetupItem(firmId, itemId, connectionId);
  }

  private readName(raw: string): string {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (name.length === 0 || name.length > FIRM_NAME_MAX_LENGTH) throw new InvalidFirmNameError();
    return name;
  }
}
