/**
 * Connection Firm Service
 *
 * Moves a connection to a firm (ADR-093). Lives in the API layer because the
 * links it has to check belong to four contexts: the source of products, the
 * shipping rules, the document rules and the waiting orders.
 *
 * @module apps/api/src/firms/application
 * @implements {IConnectionFirmService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  ConnectionsOfDifferentFirmsError,
  FIRMS_SERVICE_TOKEN,
  IFirmsService,
} from '@openlinker/core/firms';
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
import type { IConnectionFirmService } from './connection-firm.service.interface';

@Injectable()
export class ConnectionFirmService implements IConnectionFirmService {
  constructor(
    @Inject(FIRMS_SERVICE_TOKEN)
    private readonly firms: IFirmsService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly documentRules: ISalesDocumentRulesService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly orders: IOrderProvisioningResumeService
  ) {}

  async assign(connectionId: string, firmId: string): Promise<void> {
    const connection = await this.connections.get(connectionId);
    if (connection.firmId !== firmId) await this.assertNoLinkToAnotherFirm(connection, firmId);
    await this.firms.assignConnection(connectionId, firmId);
    if (!connection.firmId) await this.orders.resumeOrdersAwaitingShop(connectionId);
  }

  /** A linked connection without a firm is no obstacle: it can still join this one. */
  private async assertNoLinkToAnotherFirm(moved: Connection, firmId: string): Promise<void> {
    const [all, shares] = await Promise.all([this.connections.list(), this.firms.listShares()]);
    const byId = new Map(all.map((connection) => [connection.id, connection]));
    const usedBy = (carrierId: string, firm: string): boolean =>
      shares.some((share) => share.connectionId === carrierId && share.firmId === firm);
    const refuse = (other: Connection | undefined, shared = false): void => {
      if (other?.firmId && other.id !== moved.id && other.firmId !== firmId && !shared) {
        throw new ConnectionsOfDifferentFirmsError(moved, other);
      }
    };

    const named = moved.config['masterCatalogConnectionId'];
    if (typeof named === 'string') refuse(byId.get(named));
    for (const other of all) {
      if (other.config['masterCatalogConnectionId'] === moved.id) refuse(other);
    }

    for (const id of Object.values(readServiceChoices(moved.config))) {
      refuse(byId.get(id), usedBy(id, firmId));
    }
    for (const source of all) {
      if (Object.values(readServiceChoices(source.config)).includes(moved.id)) {
        refuse(source, source.firmId ? usedBy(moved.id, source.firmId) : false);
      }
    }

    for (const rule of await this.routing.getRules(moved.id)) {
      refuse(byId.get(rule.processorConnectionId), usedBy(rule.processorConnectionId, firmId));
    }
    if (moved.enabledCapabilities.includes('ShippingProviderManager')) {
      const elsewhere = all.filter(
        (source) => source.firmId && source.firmId !== firmId && !usedBy(moved.id, source.firmId)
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
