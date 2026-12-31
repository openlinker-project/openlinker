/**
 * Connected Accounts Test Helper (#4671)
 *
 * Fake platforms with the real services and a real database behind them, for
 * specs that ask which connection a flow picks: where an order is created, who
 * issues its document, who carries it, where a return is restocked.
 *
 * @module apps/api/test/integration/helpers
 */
import {
  ADAPTER_FACTORY_RESOLVER_TOKEN,
  ADAPTER_REGISTRY_TOKEN,
  type AdapterFactoryResolverService,
  type AdapterRegistryPort,
} from '@openlinker/core/integrations';
import { SALES_SPACES_SERVICE_TOKEN, type ISalesSpacesService } from '@openlinker/core/sales-spaces';
import { AUTO_ISSUE_TRIGGER_SERVICE_TOKEN, type IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import type { ConnectionOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import { ORDER_SYNC_SERVICE_TOKEN, type IOrderSyncService, type Order } from '@openlinker/core/orders';
import type { SalesDocumentBlockOutcome } from '@openlinker/core/sales-documents';
import { createTestOrderRecord } from '../fixtures/order.fixtures';
import type { IntegrationTestHarness } from '../setup';
import { createTestConnection } from './test-connection.helper';

const ACCOUNTS = {
  /** Like PrestaShop: products, stock, takes orders and sells. */
  shop: ['ProductMaster', 'InventoryMaster', 'OrderProcessorManager', 'OrderSource'],
  /** Like Allegro. */
  channel: ['OrderSource', 'OfferManager'],
  /** Like InPost. */
  carrier: ['ShippingProviderManager'],
  /** Like inFakt. */
  issuer: ['Invoicing'],
  /** Like Subiekt GT: issues documents and can take orders. */
  program: ['ProductMaster', 'InventoryMaster', 'OrderProcessorManager', 'Invoicing'],
} as const;
export type AccountKind = keyof typeof ACCOUNTS;

export interface ConnectedAccounts {
  add(kind: AccountKind, name: string, overrides?: Partial<ConnectionOrmEntity>): Promise<ConnectionOrmEntity>;
  /** Copy an order from `source` to where it belongs. Returns the names of the shops it was created in. */
  placeOrder(source: ConnectionOrmEntity, orderId?: string): Promise<string[]>;
  /** Offer a paid order for a document. */
  payOrder(source: ConnectionOrmEntity, orderId?: string): Promise<SalesDocumentBlockOutcome>;
  /** Connections that got a document job, by name. */
  issuers(): Promise<string[]>;
  /** Another sales space. The first one is created on its own when a sales space is needed. */
  salesSpace(name: string): Promise<string>;
  /** What the operator sees on the order. */
  routingReason(orderId?: string): Promise<string | null>;
}

const address = {
  firstName: 'Jan',
  lastName: 'Test',
  address1: 'Testowa 1',
  city: 'Poznań',
  postalCode: '60-001',
  country: 'PL',
};

function paidOrder(id: string): Order {
  return {
    id,
    orderNumber: id,
    status: 'processing',
    paymentStatus: 'paid',
    items: [{ id: 'i1', productId: 'p1', quantity: 1, price: 10, name: 'Mug' }],
    totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN', taxTreatment: 'inclusive' },
    billingAddress: address,
    shippingAddress: address,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Order;
}

export function installConnectedAccounts(harness: IntegrationTestHarness): ConnectedAccounts {
  const app = harness.getApp();
  const registry = app.get<AdapterRegistryPort>(ADAPTER_REGISTRY_TOKEN);
  const factories = app.get<AdapterFactoryResolverService>(ADAPTER_FACTORY_RESOLVER_TOKEN);
  const orderSync = app.get<IOrderSyncService>(ORDER_SYNC_SERVICE_TOKEN);
  const autoIssue = app.get<IAutoIssueTriggerService>(AUTO_ISSUE_TRIGGER_SERVICE_TOKEN);
  const salesSpaces = app.get<ISalesSpacesService>(SALES_SPACES_SERVICE_TOKEN, { strict: false });
  let created: Array<{ shop: string; order: string }> = [];

  for (const [kind, capabilities] of Object.entries(ACCOUNTS)) {
    const adapterKey = `account.${kind}.test.v1`;
    registry.register({
      adapterKey,
      platformType: `test-${kind}`,
      supportedCapabilities: [...capabilities],
      displayName: `${kind} (integration-test stub)`,
      version: '0.0.0-test',
      isDefault: true,
      requiresCredentials: false,
      carrierChoice: kind === 'channel',
    });
    factories.registerFactory(adapterKey, {
      createCapabilityAdapter: <T>(connection: { name: string }): Promise<T> =>
        Promise.resolve({
          createOrder: (order: { internalOrderId?: string }) => {
            created.push({ shop: connection.name, order: order.internalOrderId ?? '' });
            return Promise.resolve({ orderId: `${connection.name}-${created.length}` });
          },
          getSupportedDocumentTypes: () => ['invoice', 'receipt', 'correction'],
        } as unknown as T),
    });
  }

  const query = <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
    harness.getDataSource().query(sql, params);

  return {
    add: async (kind, name, overrides = {}) => {
      const connection = await createTestConnection(harness.getDataSource(), {
        platformType: `test-${kind}`,
        adapterKey: `account.${kind}.test.v1`,
        name,
        config:
          kind === 'issuer' || kind === 'program'
            ? { invoicing: { triggerModel: 'auto-on-paid' }, salesDocument: { documentKind: 'invoice' } }
            : {},
        credentialsRef: '',
        enabledCapabilities: [...ACCOUNTS[kind]],
        ...overrides,
      });
      // A shop gets only orders for products it knows (#4280).
      if (connection.enabledCapabilities.includes('OrderProcessorManager')) {
        await query(
          `INSERT INTO identifier_mappings ("entityType", "internalId", "externalId", "platformType", "connectionId")
           VALUES ('Product', 'p1', $1, $2, $3)`,
          [`p1-${name}`, connection.platformType, connection.id]
        );
      }
      return connection;
    },
    placeOrder: async (source, orderId = 'ol_order_1'): Promise<string[]> => {
      created = [];
      const known = await query(`SELECT 1 FROM order_records WHERE "internalOrderId" = $1`, [orderId]);
      if (known.length === 0) {
        await createTestOrderRecord(harness.getDataSource(), {
          internalOrderId: orderId,
          sourceConnectionId: source.id,
          syncStatus: [],
        });
      }
      await orderSync.syncOrder({ order: paidOrder(orderId), sourceConnectionId: source.id });
      return created.map(({ shop }) => shop).sort();
    },
    payOrder: (source, orderId = 'ol_order_1') =>
      autoIssue.onOrderTransition(paidOrder(orderId), source.id, `event-${orderId}`),
    issuers: async () =>
      (
        await query<{ name: string }>(
          `SELECT c.name FROM sync_jobs j JOIN connections c ON c.id::text = j."connectionId"::text
           WHERE j."jobType" = 'invoicing.issue' ORDER BY c.name`
        )
      ).map(({ name }) => name),
    salesSpace: async (name) => (await salesSpaces.create({ name })).id,
    routingReason: async (orderId = 'ol_order_1') =>
      (
        await query<{ reason: string | null }>(
          `SELECT "destinationRoutingBlockReason" AS reason FROM order_records WHERE "internalOrderId" = $1`,
          [orderId]
        )
      )[0]?.reason ?? null,
  };
}
