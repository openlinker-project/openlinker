/**
 * Packer Sales Spaces Service (#4667)
 *
 * Which orders a packer may pack. A packer is given sales spaces, an order
 * belongs to the sales space of the connection it came in through, and so the
 * answer is a list of connections. Everybody who is not a packer may see all.
 *
 * @module apps/api/src/users
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  type IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import { CONNECTION_PORT_TOKEN, type ConnectionPort } from '@openlinker/core/identifier-mapping';
import {
  SALES_SPACES_SERVICE_TOKEN,
  SalesSpaceNotFoundError,
  type ISalesSpacesService,
} from '@openlinker/core/sales-spaces';
import { Logger } from '@openlinker/shared/logging';

import {
  USER_MANAGEMENT_SERVICE_TOKEN,
  type IUserManagementService,
} from './user-management.service.interface';

@Injectable()
export class PackerSalesSpacesService {
  private readonly logger = new Logger(PackerSalesSpacesService.name);

  constructor(
    @Inject(USER_MANAGEMENT_SERVICE_TOKEN) private readonly users: IUserManagementService,
    @Inject(SALES_SPACES_SERVICE_TOKEN) private readonly salesSpaces: ISalesSpacesService,
    @Inject(CONNECTION_PORT_TOKEN) private readonly connections: ConnectionPort,
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService
  ) {}

  /**
   * The connections whose orders this user may pack; `null` when nothing is
   * closed to them. With one sales space there is nothing to choose from, and
   * the setting is not on any screen, so it is not applied either.
   */
  async allowedSources(userId: string): Promise<string[] | null> {
    const given = await this.users.getPackSalesSpaces(userId);
    if (given === null) return null;
    if ((await this.salesSpaces.list()).length < 2) return null;
    return await this.sourcesOf(given);
  }

  /** The connections whose orders belong to these sales spaces, archived ones included. */
  async sourcesOf(salesSpaceIds: readonly string[]): Promise<string[]> {
    const [live, archived] = await Promise.all([
      this.connections.list(),
      this.connections.list({ status: 'archived' }),
    ]);
    return [...live, ...archived]
      .filter(({ salesSpaceId }) => salesSpaceId != null && salesSpaceIds.includes(salesSpaceId))
      .map(({ id }) => id);
  }

  /** `null` gives every sales space, the ones added later too. */
  async set(userId: string, salesSpaceIds: readonly string[] | null): Promise<void> {
    if (salesSpaceIds !== null) {
      const known = new Set((await this.salesSpaces.list()).map(({ id }) => id));
      const unknown = salesSpaceIds.find((id) => !known.has(id));
      if (unknown !== undefined) throw new SalesSpaceNotFoundError(unknown);
    }
    await this.users.setPackSalesSpaces(
      userId,
      salesSpaceIds === null ? null : [...new Set(salesSpaceIds)]
    );
    const sources = await this.allowedSources(userId);
    const released = sources === null ? 0 : await this.worklist.releaseUnstarted(userId, sources);
    this.logger.log(
      `Pack sales spaces set: ${userId} -> ${salesSpaceIds === null ? 'all' : salesSpaceIds.join(', ')}; ` +
        `${String(released)} unstarted parcel(s) handed back`
    );
  }
}
