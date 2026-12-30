/**
 * Sales spaces Overview Service
 *
 * What the connections page draws (ADR-093). The shop and the carriers come
 * from the functions that route real orders and labels, so the page cannot show
 * a way the system does not take.
 *
 * @module apps/api/src/sales-spaces/application
 * @implements {ISalesSpacesOverviewService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  SALES_SPACES_SERVICE_TOKEN,
  ISalesSpaceScopeService,
  ISalesSpacesService,
  INSTALL_WIDE_PLATFORM_TYPE,
  type SalesSpaceScope,
} from '@openlinker/core/sales-spaces';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionPort,
  isSalesAccount,
  NO_SERVICE,
  readServiceChoices,
  type Connection,
} from '@openlinker/core/identifier-mapping';
import {
  IIntegrationsService,
  INTEGRATIONS_OAUTH_COMPLETION_REGISTRY_TOKEN,
  INTEGRATIONS_SERVICE_TOKEN,
  OAuthCompletionRegistryService,
  type AdapterMetadata,
} from '@openlinker/core/integrations';
import { parseTriggerModel } from '@openlinker/core/invoicing';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  IFulfillmentRoutingService,
  type FulfillmentRoutingResolution,
} from '@openlinker/core/mappings';
import {
  chooseOrderShop,
  IOrderRecordService,
  canTakeOrders,
  isOrderShop,
  ONE_SHOP_ORDER_DESTINATION,
  ORDER_DESTINATION_CONFIG_KEY,
  ORDER_RECORD_SERVICE_TOKEN,
  type DeliveryKind,
} from '@openlinker/core/orders';
import {
  DEFAULT_BATCH_TIME_ZONE,
  ISalesDocumentRulesService,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
} from '@openlinker/core/sales-documents';
import { Logger } from '@openlinker/shared/logging';
import type {
  AccountWay,
  ConnectionTrouble,
  SalesSpacesOverview,
  ISalesSpacesOverviewService,
  OverviewConnection,
  Serving,
} from './sales-spaces-overview.service.interface';

const UNKNOWN: Serving = { connectionId: null, by: 'unknown' };
const NOT_CHOSEN: Serving = { connectionId: null, by: 'not-chosen' };
const NOBODY: Serving = { connectionId: null, by: 'nobody' };

interface Shipping {
  readonly locker: FulfillmentRoutingResolution;
  readonly courier: FulfillmentRoutingResolution;
  /** Carriers and shops its detailed rules name. */
  readonly ruled: ReadonlySet<string>;
}

/** One rule or country setting that names an issuer. */
interface Issuing {
  readonly documentKind: string;
  readonly connectionId: string;
  readonly isRule: boolean;
  reaches(accountId: string): boolean;
}

const has = (connection: Connection, capability: string): boolean =>
  connection.enabledCapabilities.includes(capability);

@Injectable()
export class SalesSpacesOverviewService implements ISalesSpacesOverviewService {
  private readonly logger = new Logger(SalesSpacesOverviewService.name);

  constructor(
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(INTEGRATIONS_OAUTH_COMPLETION_REGISTRY_TOKEN)
    private readonly logins: OAuthCompletionRegistryService,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly documentRules: ISalesDocumentRulesService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService
  ) {}

  async read(): Promise<SalesSpacesOverview> {
    const [salesSpaces, shares, listed] = await Promise.all([
      this.salesSpaces.list(),
      this.salesSpaces.listShares(),
      this.connections.list(),
    ]);
    const connections = listed.filter((c) => c.platformType !== INSTALL_WIDE_PLATFORM_TYPE);
    const oms = listed.find((c) => c.platformType === INSTALL_WIDE_PLATFORM_TYPE);
    const accountIds = connections.filter((c) => isSalesAccount(c.enabledCapabilities)).map(({ id }) => id);

    const [scopes, adapters, activity, shipping, issuing] = await Promise.all([
      this.salesSpaceScope.forConnections(accountIds),
      this.readAdapters(connections),
      this.orUnknown(
        'orders',
        this.orders.getActivityByConnection(
          connections.map(({ id }) => id),
          DEFAULT_BATCH_TIME_ZONE
        )
      ),
      this.orUnknown('shipping', this.readShipping(accountIds)),
      this.orUnknown('documents', this.readIssuing()),
    ]);

    return {
      salesSpaces,
      oms: oms ? { id: oms.id, name: oms.name } : null,
      connections: connections.map((connection): OverviewConnection => {
        const sharedWithSalesSpaceIds = shares
          .filter((share) => share.connectionId === connection.id)
          .map(({ salesSpaceId }) => salesSpaceId);
        const scope = scopes.get(connection.id);
        const adapter = adapters.get(connection.id);
        const orders = activity?.get(connection.id);
        return {
          connection,
          salesSpaceId:
            connection.salesSpaceId ??
            (salesSpaces.length === 1 && sharedWithSalesSpaceIds.length === 0 ? salesSpaces[0].id : null),
          sharedWithSalesSpaceIds,
          ordersToday: activity ? (orders?.today ?? 0) : null,
          lastOrderAt: orders?.lastOrderAt ?? null,
          issues:
            has(connection, 'Invoicing') || has(connection, 'Fiscalization')
              ? parseTriggerModel(
                  (connection.config['invoicing'] as { triggerModel?: unknown } | undefined)
                    ?.triggerModel
                )
              : null,
          way: scope
            ? {
                ...this.shopOf(connection, adapter, scope, connections),
                ...this.carriersOf(connection, adapter, shipping?.get(connection.id)),
                ...this.issuersOf(connection, scope, connections, issuing),
                rules: {
                  shipping: (shipping?.get(connection.id)?.ruled.size ?? 0) > 0,
                  documents: (issuing ?? []).some((x) => x.isRule && x.reaches(connection.id)),
                },
              }
            : null,
          trouble: this.troubleOf(connection, adapter, salesSpaces.length > 1, sharedWithSalesSpaceIds),
        };
      }),
    };
  }

  /** The shop that gives an account its products, and the shops that get its orders. */
  private shopOf(
    account: Connection,
    adapter: AdapterMetadata | undefined,
    scope: SalesSpaceScope,
    all: readonly Connection[]
  ): Pick<AccountWay, 'shop' | 'orders'> {
    const isShop = isOrderShop(account.enabledCapabilities, adapter?.supportedCapabilities ?? []);
    const orders = chooseOrderShop({ connectionId: account.id, config: account.config, isShop });
    // Where the products come from does not depend on how many shops get the orders.
    const products =
      orders.kind === 'every-shop'
        ? chooseOrderShop({
            connectionId: account.id,
            config: { ...account.config, [ORDER_DESTINATION_CONFIG_KEY]: ONE_SHOP_ORDER_DESTINATION },
            isShop,
          })
        : orders;
    const takers = all.filter((c) => c.id !== account.id && canTakeOrders(c) && scope.allows(c));
    const shops = takers.filter((c) => c.status === 'active');
    // The order sync does the same: a source of products that takes no orders
    // (Amazon) says nothing about them, so every shop gets them.
    const namesNoTaker =
      orders.kind === 'named' &&
      !all.some((c) => c.id === orders.connectionId && has(c, 'OrderProcessorManager'));
    const shop = ((): Serving => {
      if (products.kind === 'named') return { connectionId: products.connectionId, by: 'choice' };
      if (products.kind === 'nowhere') {
        return products.reason === 'account-without-shop'
          ? NOBODY
          : { connectionId: null, by: 'shop' };
      }
      return shops.length === 1 ? { connectionId: shops[0].id, by: 'only-option' } : NOT_CHOSEN;
    })();
    return {
      shop,
      orders: {
        onlyToShop: orders.kind !== 'every-shop' && !namesNoTaker,
        otherShopIds: takers.map(({ id }) => id).filter((id) => id !== shop.connectionId),
      },
    };
  }

  private carriersOf(
    account: Connection,
    adapter: AdapterMetadata | undefined,
    shipping: Shipping | undefined
  ): Pick<AccountWay, DeliveryKind> {
    const carrierOf = (kind: DeliveryKind): Serving => {
      // The same condition the choice itself is checked with.
      if (adapter?.carrierChoice !== true) {
        return {
          connectionId: null,
          by: has(account, 'ProductMaster') && !has(account, 'OfferManager') ? 'shop' : 'marketplace',
        };
      }
      if (!shipping) return UNKNOWN;
      const { processorKind, processorConnectionId } = shipping[kind];
      if (processorKind === 'source_brokered') {
        return { connectionId: account.id, by: 'marketplace' };
      }
      if (processorKind === 'ol_managed_carrier') {
        return { connectionId: processorConnectionId, by: 'choice' };
      }
      if (readServiceChoices(account.config)[kind] === NO_SERVICE) return NOBODY;
      return this.ruledBy(shipping.ruled);
    };
    return { locker: carrierOf('locker'), courier: carrierOf('courier') };
  }

  private issuersOf(
    account: Connection,
    scope: SalesSpaceScope,
    all: readonly Connection[],
    issuing: readonly Issuing[] | undefined
  ): Pick<AccountWay, 'invoice' | 'receipt'> {
    const chosen = readServiceChoices(account.config);
    const issuerOf = (choice: string | undefined, documentKind: string): Serving => {
      if (choice === NO_SERVICE) return NOBODY;
      if (choice !== undefined) return { connectionId: choice, by: 'choice' };
      if (!issuing) return UNKNOWN;
      return this.ruledBy(
        new Set(
          issuing
            .filter((x) => x.documentKind === documentKind && x.reaches(account.id))
            .map(({ connectionId }) => connectionId)
            .filter((id) => all.some((c) => c.id === id && scope.allows(c)))
        )
      );
    };
    return {
      invoice: issuerOf(chosen.invoice, 'invoice'),
      receipt: issuerOf(chosen.receipt, 'fiscal-receipt'),
    };
  }

  private ruledBy(connectionIds: ReadonlySet<string>): Serving {
    if (connectionIds.size === 0) return NOT_CHOSEN;
    const [only] = connectionIds;
    return { connectionId: connectionIds.size === 1 ? only : null, by: 'rules' };
  }

  private troubleOf(
    connection: Connection,
    adapter: AdapterMetadata | undefined,
    severalSalesSpaces: boolean,
    sharedWithSalesSpaceIds: readonly string[]
  ): ConnectionTrouble | null {
    const { status, salesSpaceId } = connection;
    const effects: ConnectionTrouble['effects'][number][] = [];
    if (has(connection, 'OrderSource')) effects.push('orders-not-fetched');
    if (has(connection, 'OfferManager')) effects.push('offers-not-updated');
    if (has(connection, 'ShippingProviderManager') && !has(connection, 'OrderSource')) {
      effects.push('labels-not-printed');
    }
    if (has(connection, 'Invoicing') || has(connection, 'Fiscalization')) {
      effects.push('documents-not-issued');
    }
    const salesSpaceIds = [...(salesSpaceId ? [salesSpaceId] : []), ...sharedWithSalesSpaceIds];
    if (status === 'needs_reauth' || status === 'error') {
      const signsIn = adapter !== undefined && this.logins.has(adapter.adapterKey);
      return { kind: signsIn ? 'login' : 'key', effects, salesSpaceIds };
    }
    // A contract shared by the sales spaces it serves belongs to none of them on purpose.
    if (severalSalesSpaces && salesSpaceIds.length === 0 && status === 'active') return { kind: 'no-sales-space', effects, salesSpaceIds };
    return null;
  }

  private async readAdapters(
    connections: readonly Connection[]
  ): Promise<ReadonlyMap<string, AdapterMetadata>> {
    const found = await Promise.all(
      connections.map(async ({ id, platformType, adapterKey }) => {
        try {
          return [[id, await this.integrations.resolveAdapterMetadata({ platformType, adapterKey })]] as const;
        } catch {
          // Its plugin is not in this build. The connection is still listed.
          return [];
        }
      })
    );
    return new Map(found.flat());
  }

  private async readShipping(accountIds: readonly string[]): Promise<ReadonlyMap<string, Shipping>> {
    const resolve = (deliveryKind: DeliveryKind): Promise<FulfillmentRoutingResolution[]> =>
      this.routing.resolveBatch(
        accountIds.map((sourceConnectionId) => ({
          sourceConnectionId,
          sourceDeliveryMethodId: null,
          deliveryKind,
        }))
      );
    const [lockers, couriers, rules] = await Promise.all([
      resolve('locker'),
      resolve('courier'),
      this.routing.getRulesOf(accountIds),
    ]);
    return new Map(
      accountIds.map((id, index) => [
        id,
        {
          locker: lockers[index],
          courier: couriers[index],
          ruled: new Set(
            rules
              .filter((rule) => rule.sourceConnectionId === id)
              .map((rule) => rule.processorConnectionId)
          ),
        },
      ])
    );
  }

  private async readIssuing(): Promise<readonly Issuing[]> {
    const countries = await this.documentRules.listConfiguredCountries();
    const perCountry = await Promise.all(
      countries.map(async ({ country }): Promise<Issuing[]> => {
        const [rules, defaults] = await Promise.all([
          this.documentRules.listRules(country),
          this.documentRules.listCountryDefaults(country),
        ]);
        return [
          ...rules
            .filter(({ status }) => status === 'active')
            .map(({ documentKind, connectionId, conditions }) => ({
              documentKind,
              connectionId,
              isRule: true,
              reaches: (accountId: string): boolean =>
                conditions.every(
                  (condition) =>
                    condition.field !== 'sourceConnection' ||
                    condition.values.includes(accountId) === (condition.op === 'in')
                ),
            })),
          ...defaults.flatMap(({ documentKind, connectionId }) =>
            documentKind && connectionId
              ? [{ documentKind, connectionId, isRule: false, reaches: (): boolean => true }]
              : []
          ),
        ];
      })
    );
    return perCountry.flat();
  }

  /** One part that cannot be read is shown as unknown and does not take the page with it. */
  private async orUnknown<T>(part: string, read: Promise<T>): Promise<T | undefined> {
    try {
      return await read;
    } catch (error) {
      this.logger.error(`Sales spaces overview: could not read ${part}`, (error as Error).stack);
      return undefined;
    }
  }
}
