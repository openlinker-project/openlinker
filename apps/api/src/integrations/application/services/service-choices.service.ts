/**
 * Service Choices Service
 *
 * Writes who serves an account: its shop, carriers and document issuers
 * (ADR-093). All of it is one config write, so a refused part saves nothing.
 *
 * @module apps/api/src/integrations/application/services
 * @implements {IServiceChoicesService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  SALES_SPACES_SERVICE_TOKEN,
  ISalesSpaceScopeService,
  ISalesSpacesService,
} from '@openlinker/core/sales-spaces';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionNotFoundException,
  ConnectionPort,
  CATALOGUE_MODE_CONFIG_KEY,
  isSalesAccount,
  NO_SERVICE,
  OWN_SERVICE,
  readCatalogueMode,
  readServiceChoices,
  SERVICE_CHOICES_CONFIG_KEY,
  type Connection,
  type ConnectionConfig,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import {
  IOrderProvisioningResumeService,
  ISalesDocumentRuleReevaluationService,
  NO_ORDER_DESTINATION,
  ONE_SHOP_ORDER_DESTINATION,
  ORDER_DESTINATION_CONFIG_KEY,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import {
  ISalesDocumentRulesService,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
} from '@openlinker/core/sales-documents';
import { Logger } from '@openlinker/shared/logging';
import type {
  IServiceChoicesService,
  ServiceChoicesInput,
} from '../interfaces/service-choices.service.interface';
import { connectionConfigInvalid, connectionNotFound } from './connection-errors';

type Choice = Exclude<keyof ServiceChoicesInput, 'onlyToShop'>;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const has = (connection: Connection, capability: string): boolean =>
  connection.enabledCapabilities.includes(capability);

/** Which connections can be picked for each choice. */
const SERVES: Record<Choice, (connection: Connection) => boolean> = {
  shop: (c) => has(c, 'ProductMaster'),
  // A marketplace that ships its own orders is not a carrier for others.
  locker: (c) => has(c, 'ShippingProviderManager') && !has(c, 'OrderSource'),
  courier: (c) => has(c, 'ShippingProviderManager') && !has(c, 'OrderSource'),
  invoice: (c) => has(c, 'Invoicing'),
  receipt: (c) => has(c, 'Fiscalization'),
};

@Injectable()
export class ServiceChoicesService implements IServiceChoicesService {
  private readonly logger = new Logger(ServiceChoicesService.name);

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly documentRules: ISalesDocumentRulesService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly orders: IOrderProvisioningResumeService,
    @Inject(SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN)
    private readonly documents: ISalesDocumentRuleReevaluationService
  ) {}

  async choose(accountId: string, input: ServiceChoicesInput): Promise<void> {
    let account: Connection;
    try {
      account = await this.connections.get(accountId);
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) {
        throw connectionNotFound(accountId, error.message);
      }
      throw error;
    }
    if (!isSalesAccount(account.enabledCapabilities)) {
      throw this.refuse(SERVICE_CHOICES_CONFIG_KEY, `${account.name} is not a sales account`);
    }

    const all = await this.connections.list();
    const byId = new Map(all.map((connection) => [connection.id, connection]));
    for (const choice of Object.keys(SERVES) as Choice[]) {
      const value = input[choice];
      if (value === undefined || value === NO_SERVICE) continue;
      const parcel = choice === 'locker' || choice === 'courier';
      if (parcel && !(await this.choosesCarrier(account))) {
        throw this.refuse(choice, `Parcels of ${account.name} are sent from its own panel`);
      }
      if (parcel && value === OWN_SERVICE) {
        if (has(account, 'ShippingProviderManager')) continue;
        throw this.refuse(choice, `${account.name} sells no labels of its own`);
      }
      const chosen = byId.get(value);
      if (
        !chosen ||
        chosen.id === account.id ||
        chosen.status === 'disabled' ||
        chosen.status === 'archived' ||
        !SERVES[choice](chosen)
      ) {
        throw this.refuse(choice, `Connection ${value} cannot be chosen here`);
      }
      await this.salesSpaceScope.assertMayWorkTogether(account.id, chosen.id);
    }
    await this.save(account, {
      ...input,
      onlyToShop: input.onlyToShop ?? (await this.mayGoToOneShop(account, input.shop, all)),
    });
  }

  /** One shop is the rule once no other shop would lose the orders by it. */
  private async mayGoToOneShop(
    account: Connection,
    shop: string | undefined,
    all: readonly Connection[]
  ): Promise<true | undefined> {
    if (shop === undefined || shop === NO_SERVICE) return undefined;
    if (account.config[ORDER_DESTINATION_CONFIG_KEY] === NO_ORDER_DESTINATION) return true;
    const scope = await this.salesSpaceScope.forConnection(account.id);
    const others = all.some(
      (c) =>
        c.id !== account.id &&
        c.id !== shop &&
        c.status !== 'archived' &&
        has(c, 'OrderProcessorManager') &&
        scope.allows(c)
    );
    return others ? undefined : true;
  }

  async settleOnlyCandidates(connectionId: string, salesSpaceId?: string): Promise<void> {
    try {
      await this.settle(connectionId, salesSpaceId);
    } catch (error) {
      // The connection itself is saved; the page shows what is still undecided.
      this.logger.warn(
        `Could not settle the choices of connection ${connectionId}: ${(error as Error).message}`
      );
    }
  }

  private async settle(connectionId: string, salesSpaceId: string | undefined): Promise<void> {
    const active = await this.connections.list({ status: 'active' });
    if (!active.some((connection) => connection.id === connectionId)) return;
    const accounts = active.filter(
      (c) => isSalesAccount(c.enabledCapabilities) && (salesSpaceId === undefined || c.salesSpaceId === salesSpaceId)
    );
    if (accounts.length === 0) return;
    const [scopes, documentsConfigured] = await Promise.all([
      this.salesSpaceScope.forConnections(accounts.map((account) => account.id)),
      // Countries that already say who issues must not be overruled by a guess.
      this.documentRules.listConfiguredCountries().then((countries) => countries.length > 0),
    ]);

    for (const account of accounts) {
      const scope = scopes.get(account.id);
      if (scope === undefined || scope.unassigned) continue;
      const only = (serves: (c: Connection) => boolean): string | undefined => {
        const found = active.filter((c) => c.id !== account.id && serves(c) && scope.allows(c));
        const settles = account.id === connectionId || found[0]?.id === connectionId;
        return found.length === 1 && settles ? found[0].id : undefined;
      };
      const saved = readServiceChoices(account.config);
      const choices: Mutable<ServiceChoicesInput> = {};

      if (this.lacksShop(account)) {
        choices.shop = only(SERVES.shop);
        // "Pomiń produkty" was answered before: without this every order of the new
        // account would wait for a product mapping that is never coming (#4280).
        if (
          account.id === connectionId &&
          !active.some((c) => c.id !== account.id && SERVES.shop(c) && scope.allows(c)) &&
          (await this.skipsProducts(account.salesSpaceId))
        ) {
          await this.connections.update(account.id, {
            configPatch: { [CATALOGUE_MODE_CONFIG_KEY]: 'none' },
          });
        }
      }
      if (!documentsConfigured) {
        if (saved.invoice === undefined) choices.invoice = only(SERVES.invoice);
        if (saved.receipt === undefined) {
          choices.receipt = only((c) => SERVES.receipt(c) && !SERVES.invoice(c));
        }
      }
      if (saved.locker === undefined && saved.courier === undefined) {
        const carrier = (await this.ownLabelsPlanned(account, connectionId))
          ? OWN_SERVICE
          : only(SERVES.courier);
        if (
          carrier !== undefined &&
          (await this.choosesCarrier(account)) &&
          (await this.routing.getRules(account.id)).length === 0
        ) {
          choices.locker = carrier;
          choices.courier = carrier;
        }
      }
      if (Object.values(choices).some((value) => value !== undefined)) {
        await this.save(account, choices);
      }
    }
  }

  private lacksShop({ config, enabledCapabilities }: Connection): boolean {
    const named = config['masterCatalogConnectionId'];
    return (
      enabledCapabilities.includes('OfferManager') &&
      !enabledCapabilities.includes('ProductMaster') &&
      (named === undefined || named === null) &&
      config[ORDER_DESTINATION_CONFIG_KEY] !== NO_ORDER_DESTINATION &&
      readCatalogueMode(config) !== 'none'
    );
  }

  /** "Wysyłam z Allegro" was ticked in the guide before this account was connected. */
  private async ownLabelsPlanned(account: Connection, connectionId: string): Promise<boolean> {
    if (account.id !== connectionId || !has(account, 'ShippingProviderManager')) return false;
    const salesSpace = (await this.salesSpaces.list()).find(({ id }) => id === account.salesSpaceId);
    return salesSpace?.setupPlan?.marketplaceLabels === true;
  }

  private async skipsProducts(salesSpaceId: string | null | undefined): Promise<boolean> {
    const salesSpace = (await this.salesSpaces.list()).find(({ id }) => id === salesSpaceId);
    return salesSpace?.skippedSteps.includes('products') === true;
  }

  private async choosesCarrier(account: Connection): Promise<boolean> {
    const { carrierChoice } = await this.integrations.resolveAdapterMetadata({
      platformType: account.platformType,
      adapterKey: account.adapterKey,
    });
    return carrierChoice === true;
  }

  private async save(
    account: Connection,
    { shop, locker, courier, invoice, receipt, onlyToShop }: ServiceChoicesInput
  ): Promise<void> {
    const services = Object.entries({ locker, courier, invoice, receipt }).filter(
      ([, value]) => value !== undefined
    );
    const configPatch: ConnectionConfig = {};
    if (services.length > 0) {
      configPatch[SERVICE_CHOICES_CONFIG_KEY] = {
        ...readServiceChoices(account.config),
        ...Object.fromEntries(services),
      };
    }
    if (shop === NO_SERVICE) {
      configPatch['masterCatalogConnectionId'] = '';
      configPatch[ORDER_DESTINATION_CONFIG_KEY] = NO_ORDER_DESTINATION;
    } else {
      if (shop !== undefined) {
        configPatch['masterCatalogConnectionId'] = shop;
        if (readCatalogueMode(account.config) === 'none') configPatch['catalogueMode'] = 'linked';
      }
      if (onlyToShop !== undefined) {
        configPatch[ORDER_DESTINATION_CONFIG_KEY] = onlyToShop ? ONE_SHOP_ORDER_DESTINATION : null;
      }
    }
    if (Object.keys(configPatch).length === 0) return;
    await this.connections.update(account.id, { configPatch });

    // The choice is saved. What waited for it also moves on its own later.
    try {
      if (shop !== undefined || onlyToShop !== undefined) await this.orders.resumeOrdersAwaitingShop(account.id);
      if (invoice !== undefined || receipt !== undefined) {
        await this.documents.requestAccountReevaluation(account.id);
      }
    } catch (error) {
      this.logger.warn(
        `Orders of ${account.id} were not re-driven after its choices changed: ${(error as Error).message}`
      );
    }
  }

  private refuse(choice: string, message: string): ReturnType<typeof connectionConfigInvalid> {
    return connectionConfigInvalid(choice, 'one-of', message);
  }
}
