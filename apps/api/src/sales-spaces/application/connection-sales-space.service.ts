/**
 * Connection Sales space Service
 *
 * Moves a connection to a sales space (ADR-093). Lives in the API layer because the
 * links it has to check belong to four contexts: the source of products, the
 * shipping rules, the document rules and the waiting orders.
 *
 * @module apps/api/src/sales-spaces/application
 * @implements {IConnectionSalesSpaceService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  ConnectionsOfDifferentSalesSpacesError,
  SALES_SPACES_SERVICE_TOKEN,
  ISalesSpacesService,
} from '@openlinker/core/sales-spaces';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionPort,
  readServiceChoices,
  type Connection,
} from '@openlinker/core/identifier-mapping';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import {
  IOrderProvisioningResumeService,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import {
  ISalesDocumentRulesService,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
} from '@openlinker/core/sales-documents';
import type { IConnectionSalesSpaceService } from './connection-sales-space.service.interface';

@Injectable()
export class ConnectionSalesSpaceService implements IConnectionSalesSpaceService {
  constructor(
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly documentRules: ISalesDocumentRulesService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly orders: IOrderProvisioningResumeService
  ) {}

  async assign(connectionId: string, salesSpaceId: string): Promise<void> {
    const connection = await this.connections.get(connectionId);
    if (connection.salesSpaceId !== salesSpaceId)
      await this.assertNoLinkToAnotherSalesSpace(connection, salesSpaceId);
    await this.salesSpaces.assignConnection(connectionId, salesSpaceId);
    if (!connection.salesSpaceId) await this.orders.resumeOrdersAwaitingShop(connectionId);
  }

  /** A linked connection without a sales space is no obstacle: it can still join this one. */
  private async assertNoLinkToAnotherSalesSpace(
    moved: Connection,
    salesSpaceId: string
  ): Promise<void> {
    const [all, shares] = await Promise.all([
      this.connections.list(),
      this.salesSpaces.listShares(),
    ]);
    const byId = new Map(all.map((connection) => [connection.id, connection]));
    const usedBy = (carrierId: string, salesSpace: string): boolean =>
      shares.some((share) => share.connectionId === carrierId && share.salesSpaceId === salesSpace);
    const refuse = (other: Connection | undefined, shared = false): void => {
      if (
        other?.salesSpaceId &&
        other.id !== moved.id &&
        other.salesSpaceId !== salesSpaceId &&
        !shared
      ) {
        throw new ConnectionsOfDifferentSalesSpacesError(moved, other);
      }
    };

    const named = moved.config['masterCatalogConnectionId'];
    if (typeof named === 'string') refuse(byId.get(named));
    for (const other of all) {
      if (other.config['masterCatalogConnectionId'] === moved.id) refuse(other);
    }

    for (const id of Object.values(readServiceChoices(moved.config))) {
      refuse(byId.get(id), usedBy(id, salesSpaceId));
    }
    for (const source of all) {
      if (Object.values(readServiceChoices(source.config)).includes(moved.id)) {
        refuse(source, source.salesSpaceId ? usedBy(moved.id, source.salesSpaceId) : false);
      }
    }

    for (const rule of await this.routing.getRules(moved.id)) {
      refuse(
        byId.get(rule.processorConnectionId),
        usedBy(rule.processorConnectionId, salesSpaceId)
      );
    }
    if (moved.enabledCapabilities.includes('ShippingProviderManager')) {
      const elsewhere = all.filter(
        (source) =>
          source.salesSpaceId &&
          source.salesSpaceId !== salesSpaceId &&
          !usedBy(moved.id, source.salesSpaceId)
      );
      for (const rule of await this.routing.getRulesOf(elsewhere.map(({ id }) => id))) {
        if (rule.processorConnectionId === moved.id) refuse(byId.get(rule.sourceConnectionId));
      }
    }

    for (const { country } of await this.documentRules.listConfiguredCountries()) {
      for (const rule of await this.documentRules.listRules(country)) {
        const sources = rule.conditions.flatMap((condition) =>
          condition.field === 'sourceConnection' && condition.op === 'in' ? condition.values : []
        );
        if (sources.includes(moved.id)) refuse(byId.get(rule.connectionId));
        if (rule.connectionId === moved.id) sources.forEach((id) => refuse(byId.get(id)));
      }
    }
  }
}
