/**
 * InPost Von Halsky orders - vertical slice (#4691)
 *
 * Creates a connection over HTTP, polls the order list, ingests the orders and
 * cancels one, through the real plugin, core services, Postgres and Redis. Only
 * the outbound calls to InPost are stubbed (`global.fetch`). The orders and
 * refunds have the shape that InPost Stage returned (#4658), with invented
 * personal data.
 *
 * No worker runs in the API harness, so the test calls the ingestion of each
 * queued order itself.
 *
 * @module apps/api/test/integration/inpost-vonhalsky
 */
import { randomUUID } from 'crypto';
import type { RedisClientType } from 'redis';
import type { DataSource } from 'typeorm';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  ORDER_INGESTION_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  type IOrderIngestionService,
  type IOrderRecordService,
  type OrderRecord,
} from '@openlinker/core/orders';
import { SYNC_CURSORS_SERVICE_TOKEN, type ISyncCursorsService } from '@openlinker/core/sync';
import { VONHALSKY_PLATFORM_TYPE } from '@openlinker/integrations-inpost-vonhalsky';
import { REDIS_STREAM_NAMES } from '@openlinker/shared/redis';

import { loginAsAdmin } from '../helpers/test-auth.helper';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from '../setup';

const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
const TOKEN_URL = 'https://stage-account.inpost-group.com/oauth2/token';
const API_URL = 'https://stage-api.inpost-group.com/inpsa';
const ORDERS_PATH = `/inpsa/v1/organizations/${ORGANIZATION_ID}/orders`;
const REFUNDS_PATH = `/inpsa/v2/organizations/${ORGANIZATION_ID}/refunds`;

const CURSOR_KEY = 'inpost.orders.updatedAtCursor';
const OFFER_ID = '7d0f3f52-6c0e-4a0b-9f0b-0d2f8f1f0001';
const LOCKER_ORDER = 'VH-1001';
const COURIER_ORDER = 'VH-1002';
const HASHED_EMAIL = 'Qk3v9TzLw81.XyZ@market.inpostpay.pl';

type Json = Record<string, unknown>;

const pln = (amount: number): Json => ({ amount, currency: 'PLN' });

const address = (street: string, city: string, postCode: string): Json => ({
  street,
  building: '3',
  flat: null,
  city,
  postCode,
  state: null,
  countryCode: 'PL',
});

function buildOrder(id: string, at: string, overrides: Json): Json {
  const unit = {
    offer: {
      offerId: OFFER_ID,
      externalId: 'SHOE-42',
      product: { productId: 'p-1', name: 'Buty testowe 42', sku: 'SHOE-42' },
      price: pln(49.99),
      finalPrice: pln(49.99),
      basePrice: pln(49.99),
    },
  };
  return {
    id,
    organizationId: ORGANIZATION_ID,
    createdAt: at,
    updatedAt: at,
    status: 'ACCEPTED',
    customer: {
      email: HASHED_EMAIL,
      firstName: 'Anna',
      lastName: 'Testowa',
      phoneNumber: '+48500100200',
      address: address('Lipowa', 'Poznań', '60-101'),
    },
    invoice: null,
    comment: null,
    orderLines: [unit, unit],
    basePrice: pln(99.98),
    paymentDetails: {
      selectedPaymentType: 'BLIK_CODE',
      payments: [{ paymentId: 'pay-1', paymentType: 'BLIK_CODE', paymentDate: at }],
    },
    ...overrides,
  };
}

const lockerOrder = (at: string): Json =>
  buildOrder(LOCKER_ORDER, at, {
    delivery: {
      deliveryType: 'APM',
      deliveryPoint: 'LUB01M',
      name: '',
      email: HASHED_EMAIL,
      phoneNumber: '+48500100201',
      address: address('Magazynowa', 'Luboń', '62-030'),
      price: pln(9.99),
      parcels: [],
      courierNote: null,
    },
    finalPrice: pln(109.97),
  });

const courierOrder = (at: string): Json =>
  buildOrder(COURIER_ORDER, at, {
    delivery: {
      deliveryType: 'COURIER',
      deliveryPoint: null,
      name: 'Jan Odbiorca',
      email: HASHED_EMAIL,
      phoneNumber: '+48500100202',
      address: address('Polna', 'Gniezno', '62-200'),
      price: pln(0),
      parcels: [],
      courierNote: 'Domofon nie działa',
    },
    invoice: {
      email: 'faktury@firma.example',
      legalForm: 'COMPANY',
      companyName: 'Firma Testowa sp. z o.o.',
      firstName: null,
      lastName: null,
      taxIdPrefix: null,
      taxId: '5260001246',
      address: address('Biurowa', 'Warszawa', '00-950'),
    },
    finalPrice: pln(99.98),
  });

const refund = (amount: number, refundPaymentStatus: string): Json => ({
  id: randomUUID(),
  submissionId: randomUUID(),
  dateSubmitted: '2026-12-29T10:00:00.000Z',
  status: 'ACCEPTED',
  updatedAt: '2026-12-29T10:00:10.000Z',
  orderId: LOCKER_ORDER,
  refundAmount: pln(amount),
  refundPaymentStatus,
  refundSource: 'INDEPENDENT',
  source: 'MERCHANT',
});

describe('InPost Von Halsky orders (#4691)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  let token: string;
  let connectionId: string;
  const originalFetch = global.fetch;

  /** What InPost holds. The stub answers from it. */
  let orders: Json[];
  let refunds: Json[] | 'down';

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
  });

  beforeEach(async () => {
    orders = [];
    refunds = [];
    global.fetch = jest.fn(answerAsInPost) as unknown as typeof fetch;
    token = await loginAsAdmin(harness.getHttp(), dataSource);
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  function answerAsInPost(input: unknown): Promise<Response> {
    const json = (status: number, body: unknown): Promise<Response> =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (String(input) === TOKEN_URL) {
      return json(200, { access_token: 'token', expires_in: 599, token_type: 'Bearer' });
    }
    const url = new URL(String(input));
    if (!String(input).startsWith(API_URL)) {
      return Promise.reject(new Error(`Unexpected outbound call: ${url.origin}`));
    }
    const list = (rows: Json[]): { rows: Json[]; page: Json } => {
      const limit = Number(url.searchParams.get('limit'));
      const offset = Number(url.searchParams.get('offset'));
      return { rows: rows.slice(offset, offset + limit), page: { limit, offset, total: rows.length } };
    };
    if (url.pathname === REFUNDS_PATH) {
      if (refunds === 'down') {
        return Promise.reject(new Error('socket hang up'));
      }
      const { rows, page } = list(refunds);
      return json(200, { items: rows, page });
    }
    if (url.pathname === ORDERS_PATH) {
      const since = url.searchParams.get('updatedAtGte') ?? '';
      const direction = url.searchParams.get('sort') === '-updatedAt' ? -1 : 1;
      const { rows, page } = list(
        orders
          .filter((order) => String(order.updatedAt) >= since)
          .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)) * direction)
      );
      return json(200, { data: rows, page });
    }
    const order = orders.find((row) => url.pathname === `${ORDERS_PATH}/${String(row.id)}`);
    return order ? json(200, order) : json(404, { errorCode: 'NOT_FOUND' });
  }

  function get<T>(symbol: symbol): T {
    return harness.getApp().get<T>(symbol, { strict: false });
  }

  async function createConnection(orderSyncStart: Json): Promise<string> {
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Von Halsky Stage',
        platformType: VONHALSKY_PLATFORM_TYPE,
        config: { environment: 'stage', organizationId: ORGANIZATION_ID },
        credentials: { clientId: 'client-id', clientSecret: 'client-secret' },
        orderSyncStart,
      })
      .expect(201);
    return (response.body as { id: string }).id;
  }

  /** Links the offer to a variant, as the offer scan does. */
  async function linkOffer(): Promise<string> {
    const productId = `ol_product_${randomUUID().replace(/-/g, '')}`;
    const variantId = `ol_variant_${randomUUID().replace(/-/g, '')}`;
    await dataSource.query(
      `INSERT INTO products (id, name, "createdAt", "updatedAt") VALUES ($1, $2, now(), now())`,
      [productId, 'Buty testowe']
    );
    await dataSource.query(
      `INSERT INTO product_variants (id, "productId", attributes, "createdAt", "updatedAt")
       VALUES ($1, $2, '{}'::jsonb, now(), now())`,
      [variantId, productId]
    );
    await get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN).createMapping(
      CORE_ENTITY_TYPE.Offer,
      OFFER_ID,
      connectionId,
      variantId
    );
    return variantId;
  }

  const poll = (): ReturnType<IOrderIngestionService['ingestOrders']> =>
    get<IOrderIngestionService>(ORDER_INGESTION_SERVICE_TOKEN).ingestOrders(connectionId, {
      cursorKey: CURSOR_KEY,
      limit: 90,
    });

  async function ingest(externalOrderId: string): Promise<OrderRecord> {
    await get<IOrderIngestionService>(ORDER_INGESTION_SERVICE_TOKEN).syncOrderFromSource(
      connectionId,
      externalOrderId
    );
    const internalOrderId = await get<IIdentifierMappingService>(
      IDENTIFIER_MAPPING_SERVICE_TOKEN
    ).getInternalId(CORE_ENTITY_TYPE.Order, externalOrderId, connectionId);
    const record = await get<IOrderRecordService>(ORDER_RECORD_SERVICE_TOKEN).getOrderRecord(
      internalOrderId ?? ''
    );
    if (record === null) {
      throw new Error(`The order ${externalOrderId} was not stored`);
    }
    return record;
  }

  /** The orders that the polls queued for this connection. */
  async function queuedOrders(): Promise<string[]> {
    const redis = harness.getApp().get<RedisClientType>('REDIS_CLIENT');
    const entries = await redis.xRange(REDIS_STREAM_NAMES.jobsSync, '-', '+');
    return entries
      .filter(
        ({ message }) =>
          message.jobType === 'marketplace.order.sync' && message.connectionId === connectionId
      )
      .map(({ message }) => (JSON.parse(message.payloadJson) as { externalOrderId: string }).externalOrderId);
  }

  function cancel(internalOrderId: string): ReturnType<ReturnType<typeof harness.getHttp>['post']> {
    return harness
      .getHttp()
      .post(`/v1/orders/${internalOrderId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'buyer-request', acknowledgeAcceptedWork: true });
  }

  it('should start a connection from the chosen date and queue each order once', async () => {
    orders = [lockerOrder('2026-11-30T10:00:00.000Z'), courierOrder('2026-12-02T10:00:00.000Z')];
    connectionId = await createConnection({ mode: 'from', from: '2026-12-01' });

    expect(await poll()).toMatchObject({ fetched: 0, committed: true });
    const cursors = get<ISyncCursorsService>(SYNC_CURSORS_SERVICE_TOKEN);
    expect(await cursors.getCursor(connectionId, CURSOR_KEY)).toBe('2026-11-30T23:00:00.000Z');

    expect(await poll()).toMatchObject({ fetched: 1, enqueued: 1, committed: true });
    await cursors.advanceCursor(connectionId, CURSOR_KEY, '2026-11-30T23:00:00.000Z');
    expect(await poll()).toMatchObject({ fetched: 1 });
    expect(await queuedOrders()).toEqual([COURIER_ORDER]);
  });

  it('should import no older order when a connection starts from now', async () => {
    orders = [courierOrder('2026-12-02T10:00:00.000Z')];
    connectionId = await createConnection({ mode: 'now' });

    await poll();
    expect(await poll()).toMatchObject({ fetched: 0 });

    orders.push(lockerOrder(new Date().toISOString()));
    expect(await poll()).toMatchObject({ fetched: 1 });
    expect(await queuedOrders()).toEqual([LOCKER_ORDER]);
  });

  it('should store a courier order with an invoice request, and change nothing on a replay', async () => {
    orders = [courierOrder('2026-12-02T10:00:00.000Z')];
    connectionId = await createConnection({ mode: 'all' });
    const variantId = await linkOffer();

    const record = await ingest(COURIER_ORDER);
    expect(record.recordStatus).toBe('ready');
    expect(record.orderSnapshot).toMatchObject({
      status: 'processing',
      customerEmail: HASHED_EMAIL,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      buyerWantsInvoice: true,
      shipping: { methodId: 'COURIER' },
      items: [{ id: `${OFFER_ID}:4999`, variantId, quantity: 2, price: 49.99 }],
      totals: { subtotal: 99.98, shipping: 0, total: 99.98, currency: 'PLN' },
      shippingAddress: { firstName: 'Jan', lastName: 'Odbiorca', city: 'Gniezno' },
      billingAddress: {
        company: 'Firma Testowa sp. z o.o.',
        city: 'Warszawa',
        taxId: '5260001246',
      },
    });
    expect(record.buyerNote).toBe('Domofon nie działa');

    const replayed = await ingest(COURIER_ORDER);
    expect(replayed.internalOrderId).toBe(record.internalOrderId);
    expect(replayed.orderSnapshot).toEqual(record.orderSnapshot);
    expect(replayed.lastAmendmentChanges).toEqual(record.lastAmendmentChanges);
  });

  it('should keep the locker out of the billing address', async () => {
    orders = [lockerOrder('2026-12-02T10:00:00.000Z')];
    connectionId = await createConnection({ mode: 'all' });
    await linkOffer();

    const { orderSnapshot } = await ingest(LOCKER_ORDER);
    expect(orderSnapshot).toMatchObject({
      pickupPoint: { id: 'LUB01M' },
      shippingAddress: { address1: 'Magazynowa 3', phone: '+48500100201' },
      billingAddress: { address1: 'Lipowa 3', city: 'Poznań' },
    });
  });

  describe('cancelling a paid order', () => {
    let internalOrderId: string;

    beforeEach(async () => {
      orders = [lockerOrder('2026-12-02T10:00:00.000Z')];
      connectionId = await createConnection({ mode: 'all' });
      await linkOffer();
      ({ internalOrderId } = await ingest(LOCKER_ORDER));
    });

    it.each([
      ['there is no refund', [], 'CHANNEL_CANNOT_CANCEL_PAID_ORDER'],
      ['a part was refunded', [refund(99.98, 'REFUNDED')], 'CHANNEL_CANNOT_CANCEL_PAID_ORDER'],
      ['the refund is not paid yet', [refund(109.97, 'NEW')], 'CHANNEL_REFUND_NOT_SETTLED'],
      ['InPost does not answer', 'down', 'CHANNEL_CANCEL_CHECK_FAILED'],
    ] as Array<[string, Json[] | 'down', string]>)(
      'should refuse and keep the bought label when %s',
      async (_name, held, code) => {
        refunds = held;
        const label = await seedLabel(internalOrderId);

        const response = await cancel(internalOrderId).expect(409);
        expect(response.body).toMatchObject({ code });

        const [stored] = await dataSource.query<Array<{ status: string }>>(
          `SELECT status FROM shipments WHERE id = $1`,
          [label]
        );
        expect(stored.status).toBe('generated');
        const record = await get<IOrderRecordService>(ORDER_RECORD_SERVICE_TOKEN).getOrderRecord(
          internalOrderId
        );
        expect(record?.cancelledAt).toBeNull();
      }
    );

    it('should cancel after a full refund, stop the packing work and give the stock back', async () => {
      refunds = [refund(109.97, 'REFUNDED')];
      const workId = `ol_fulfillmentwork_${randomUUID().replace(/-/g, '')}`;
      await dataSource.query(
        `INSERT INTO fulfillment_works (id, "orderId", status, "requestStatus")
         VALUES ($1, $2, 'open', 'unsubmitted')`,
        [workId, internalOrderId]
      );

      const response = await cancel(internalOrderId).expect(200);
      expect(response.body).toMatchObject({
        status: 'cancelled',
        cancelledWorkIds: [workId],
        stockRestoreEnqueued: true,
      });
      const [work] = await dataSource.query<Array<{ status: string }>>(
        `SELECT status FROM fulfillment_works WHERE id = $1`,
        [workId]
      );
      expect(work.status).toBe('cancelled');
    });
  });

  async function seedLabel(orderId: string): Promise<string> {
    const id = `ol_shipment_${randomUUID().replace(/-/g, '')}`;
    await dataSource.query(
      `INSERT INTO shipments
         (id, "orderId", "connectionId", direction, "shippingMethod", status, "providerShipmentId")
       VALUES ($1, $2, $3, 'outbound', 'paczkomat', 'generated', 'shipx-1')`,
      [id, orderId, connectionId]
    );
    return id;
  }
});
