/**
 * Orders Placed From Int-Spec (#4776)
 *
 * The floor "orders placed from" against real Postgres and Redis, through the
 * real services:
 *
 *   P1 - the first poll of a "now" connection writes the floor; an order the
 *        source placed before it is skipped with no trace in OpenLinker (no
 *        internal id), also when it changes later, while an order placed after
 *        it is ingested.
 *   P2 - an admin edits and removes the floor over HTTP, the sync-status read
 *        reports it, and a range import that starts before the floor is refused.
 *
 * A fake `OrderSource` is registered through the same registry seam real
 * adapters use. Its orders carry an unmapped offer, so an ingested order stops
 * at "awaiting mapping" (#4040): enough to show it was taken in, without a
 * destination.
 *
 * @module apps/api/test/integration/orders
 */
import {
  ADAPTER_FACTORY_RESOLVER_TOKEN,
  ADAPTER_REGISTRY_TOKEN,
  type AdapterFactoryResolverService,
  type AdapterRegistryPort,
} from '@openlinker/core/integrations';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  ORDER_INGESTION_SERVICE_TOKEN,
  OrderPlacedBeforeSyncStartError,
  type IncomingOrder,
  type IOrderIngestionService,
  type OrderFeedInput,
  type OrderFeedOutput,
  type OrderSourcePort,
} from '@openlinker/core/orders';
import {
  ORDERS_PLACED_FROM_CURSOR_KEY,
  SYNC_CURSORS_SERVICE_TOKEN,
  type ISyncCursorsService,
} from '@openlinker/core/sync';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from '../setup';
import { loginAsAdmin } from '../helpers/test-auth.helper';
import { createIncomingOrderForCarrierMapping } from '../fixtures/incoming-order.fixtures';

const ADAPTER_KEY = 'test.ordersource.placedfrom.v1';
const PLATFORM_TYPE = 'testshopfloor';
const CURSOR_KEY = 'testshopfloor.orders.feedCursor';
const HEAD = '00000007';

const orders = new Map<string, IncomingOrder>();

class FakeOrderSource implements OrderSourcePort {
  listOrderFeed(_input: OrderFeedInput): Promise<OrderFeedOutput> {
    return Promise.resolve({ items: [], nextCursor: null });
  }
  getOrder({ externalOrderId }: { externalOrderId: string }): Promise<IncomingOrder> {
    const order = orders.get(externalOrderId);
    return order ? Promise.resolve(order) : Promise.reject(new Error(`unknown ${externalOrderId}`));
  }
  headCursor(): Promise<string | null> {
    return Promise.resolve(HEAD);
  }
  listOrdersInWindow(): Promise<{ items: []; nextCursor: null; done: true }> {
    return Promise.resolve({ items: [], nextCursor: null, done: true });
  }
}

function order(externalOrderId: string, placedAt: string): IncomingOrder {
  return createIncomingOrderForCarrierMapping({
    externalOrderId,
    methodId: 'method-1',
    externalOfferId: `unmapped-offer-${externalOrderId}`,
    placedAt,
  });
}

describe('Orders placed from (#4776)', () => {
  let harness: IntegrationTestHarness;
  let ingestion: IOrderIngestionService;
  let cursors: ISyncCursorsService;
  let mappings: IIdentifierMappingService;

  beforeAll(async () => {
    harness = await getTestHarness();
    const app = harness.getApp();
    ingestion = app.get<IOrderIngestionService>(ORDER_INGESTION_SERVICE_TOKEN);
    cursors = app.get<ISyncCursorsService>(SYNC_CURSORS_SERVICE_TOKEN);
    mappings = app.get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN);

    app.get<AdapterRegistryPort>(ADAPTER_REGISTRY_TOKEN).register({
      adapterKey: ADAPTER_KEY,
      platformType: PLATFORM_TYPE,
      supportedCapabilities: ['OrderSource'],
      orderSyncStartModes: ['now', 'from', 'all'],
      orderWindowImport: true,
      requiresCredentials: false,
      displayName: 'Orders placed from test source',
      version: '0.0.0-test',
      isDefault: false,
    });
    app
      .get<AdapterFactoryResolverService>(ADAPTER_FACTORY_RESOLVER_TOKEN)
      .registerFactory(ADAPTER_KEY, {
        createCapabilityAdapter: <T>(): Promise<T> =>
          Promise.resolve(new FakeOrderSource() as unknown as T),
      });
  });

  afterEach(async () => {
    orders.clear();
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function adminToken(): Promise<string> {
    return loginAsAdmin(harness.getHttp(), harness.getDataSource());
  }

  async function createConnection(token: string): Promise<string> {
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Placed-from test shop',
        platformType: PLATFORM_TYPE,
        adapterKey: ADAPTER_KEY,
        config: {},
        enabledCapabilities: ['OrderSource'],
        orderSyncStart: { mode: 'now' },
      })
      .expect(201);
    return (response.body as { id: string }).id;
  }

  async function internalId(connectionId: string, externalOrderId: string): Promise<string | null> {
    return mappings.getInternalId(CORE_ENTITY_TYPE.Order, externalOrderId, connectionId);
  }

  it('P1: skips an order placed before the floor, also when it changes later, and ingests a newer one', async () => {
    const connectionId = await createConnection(await adminToken());
    const beforePoll = Date.now();

    await ingestion.ingestOrders(connectionId, { cursorKey: CURSOR_KEY, limit: 50 });

    const floorRaw = await cursors.getCursor(connectionId, ORDERS_PLACED_FROM_CURSOR_KEY);
    expect(floorRaw).not.toBeNull();
    const floor = new Date(floorRaw as string).getTime();
    expect(floor).toBeGreaterThanOrEqual(beforePoll - 1000);

    orders.set('OLD-1', order('OLD-1', new Date(floor - 60 * 60 * 1000).toISOString()));
    orders.set('NEW-1', order('NEW-1', new Date(floor + 60 * 1000).toISOString()));

    await expect(ingestion.syncOrderFromSource(connectionId, 'OLD-1')).rejects.toBeInstanceOf(
      OrderPlacedBeforeSyncStartError
    );
    // A later change of the same old order is skipped the same way.
    await expect(
      ingestion.syncOrderFromSource(connectionId, 'OLD-1', 'evt-2', 'updated')
    ).rejects.toBeInstanceOf(OrderPlacedBeforeSyncStartError);
    expect(await internalId(connectionId, 'OLD-1')).toBeNull();

    await ingestion.syncOrderFromSource(connectionId, 'NEW-1');
    expect(await internalId(connectionId, 'NEW-1')).not.toBeNull();
  });

  it('P2: an admin edits and removes the floor; a range import before it is refused', async () => {
    const token = await adminToken();
    const connectionId = await createConnection(token);
    const http = harness.getHttp();

    await http
      .put(`/v1/connections/${connectionId}/order-sync/placed-from`)
      .set('Authorization', `Bearer ${token}`)
      .send({ placedFrom: '2026-12-01T08:00:00.000Z' })
      .expect(200, { placedFrom: '2026-12-01T08:00:00.000Z' });

    const status = await http
      .get(`/v1/connections/${connectionId}/sync-status`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect((status.body as { ordersPlacedFrom: string | null }).ordersPlacedFrom).toBe(
      '2026-12-01T08:00:00.000Z'
    );

    const refused = await http
      .post(`/v1/connections/${connectionId}/order-import`)
      .set('Authorization', `Bearer ${token}`)
      .send({ from: '2026-11-01', direction: 'oldest-first' })
      .expect(400);
    expect((refused.body as { code?: string }).code).toBe('ORDER_IMPORT_BEFORE_PLACED_FROM');

    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const invalid = await http
      .put(`/v1/connections/${connectionId}/order-sync/placed-from`)
      .set('Authorization', `Bearer ${token}`)
      .send({ placedFrom: future })
      .expect(400);
    expect((invalid.body as { code?: string }).code).toBe('ORDERS_PLACED_FROM_INVALID');

    await http
      .put(`/v1/connections/${connectionId}/order-sync/placed-from`)
      .set('Authorization', `Bearer ${token}`)
      .send({ placedFrom: null })
      .expect(200, { placedFrom: null });
    expect(await cursors.getCursor(connectionId, ORDERS_PLACED_FROM_CURSOR_KEY)).toBeNull();
  });
});
