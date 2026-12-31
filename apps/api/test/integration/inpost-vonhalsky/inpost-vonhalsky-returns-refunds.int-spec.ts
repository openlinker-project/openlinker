/**
 * InPost Von Halsky returns and refunds - vertical slice (#4695)
 *
 * Reads a return, refunds it over HTTP and retries a declined payment, through
 * the real plugin, core services, Postgres and Redis. Only the outbound calls to
 * InPost are stubbed (`global.fetch`). The answers follow InPost's specification
 * 1.7.12, with invented personal data.
 *
 * The subject is money: how many calls reach InPost, and how many refunds
 * OpenLinker records.
 *
 * @module apps/api/test/integration/inpost-vonhalsky
 */
import type { DataSource } from 'typeorm';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  isRefundObservationEnabled,
  ORDER_INGESTION_SERVICE_TOKEN,
  ORDER_REFUND_FEED_SERVICE_TOKEN,
  ORDER_REFUND_OBSERVATION_SERVICE_TOKEN,
  REFUND_OBSERVATION_ENV_VAR,
  type IOrderIngestionService,
  type IOrderRefundFeedService,
  type IOrderRefundObservationService,
} from '@openlinker/core/orders';
import {
  RETURN_INGESTION_SERVICE_TOKEN,
  type IReturnIngestionService,
} from '@openlinker/core/returns';
import { VONHALSKY_PLATFORM_TYPE } from '@openlinker/integrations-inpost-vonhalsky';

import { loginAsAdmin } from '../helpers/test-auth.helper';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from '../setup';

const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
const TOKEN_URL = 'https://stage-account.inpost-group.com/oauth2/token';
const V1 = `/inpsa/v1/organizations/${ORGANIZATION_ID}`;
const V2 = `/inpsa/v2/organizations/${ORGANIZATION_ID}`;

const ORDER_ID = 'VH-1001';
const RETURN_ID = '6f1c1f0a-2f0b-4b5d-8d0a-0e6a4b2c0001';
const REFUND_ID = '423e4567-e89b-42d3-a456-426614174003';
const CLAIM_ID = '9b1c1f0a-2f0b-4b5d-8d0a-0e6a4b2c0009';
const OFFER_ID = '7d0f3f52-6c0e-4a0b-9f0b-0d2f8f1f0001';
const BUYER_PHONE = '+48500100200';
const REFUND_CURSOR = 'inpost.refunds.updatedAtCursor';

type Json = Record<string, unknown>;

const pln = (amount: number): Json => ({ amount, currency: 'PLN' });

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

const address = {
  street: 'Lipowa',
  building: '3',
  flat: null,
  city: 'Poznań',
  postCode: '60-101',
  state: null,
  countryCode: 'PL',
};

const ORDER: Json = {
  id: ORDER_ID,
  organizationId: ORGANIZATION_ID,
  createdAt: '2026-12-02T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  status: 'ACCEPTED',
  customer: {
    email: 'buyer@example.com',
    firstName: 'Anna',
    lastName: 'Testowa',
    phoneNumber: BUYER_PHONE,
    address,
  },
  invoice: null,
  comment: null,
  orderLines: [unit, unit],
  basePrice: pln(99.98),
  finalPrice: pln(99.98),
  paymentDetails: {
    selectedPaymentType: 'BLIK_CODE',
    payments: [
      { paymentId: 'pay-1', paymentType: 'BLIK_CODE', paymentDate: '2026-12-02T10:00:00.000Z' },
    ],
  },
  delivery: {
    deliveryType: 'COURIER',
    deliveryPoint: null,
    name: 'Anna Testowa',
    email: 'buyer@example.com',
    phoneNumber: BUYER_PHONE,
    address,
    price: pln(0),
    parcels: [],
    courierNote: null,
  },
};

interface HeldRefund {
  id: string;
  amount: Json;
  paymentStatus: string;
  updatedAt: string;
}

describe('InPost Von Halsky returns and refunds (#4695)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  let token: string;
  let connectionId: string;
  const originalFetch = global.fetch;
  const originalObservation = process.env[REFUND_OBSERVATION_ENV_VAR];

  /** What InPost holds. The stub answers from it. */
  let refund: HeldRefund | null;
  let returnStatus: string;
  let claimState: string;
  /** What the buyer asks for in the claim. */
  let claimWish: string;
  /** The payment status that a new refund gets. */
  let paysAs: string;
  /** Every write that reached InPost. */
  let writes: string[];
  let loseNextWrite: boolean;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
  });

  beforeEach(async () => {
    refund = null;
    returnStatus = 'NEW';
    claimState = 'NEW';
    claimWish = 'REFUND';
    paysAs = 'REFUNDED';
    writes = [];
    loseNextWrite = false;
    process.env[REFUND_OBSERVATION_ENV_VAR] = 'true';
    global.fetch = jest.fn(answerAsInPost) as unknown as typeof fetch;
    token = await loginAsAdmin(harness.getHttp(), dataSource);
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    if (originalObservation === undefined) {
      delete process.env[REFUND_OBSERVATION_ENV_VAR];
    } else {
      process.env[REFUND_OBSERVATION_ENV_VAR] = originalObservation;
    }
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function answerAsInPost(input: unknown, init: RequestInit = {}): Promise<Response> {
    const json = (status: number, body?: unknown): Response =>
      new Response(body === undefined ? null : JSON.stringify(body), { status });
    const list = (...items: Json[]): Response =>
      json(200, { items, page: { limit: 30, offset: 0, total: items.length } });
    if (String(input) === TOKEN_URL) {
      return json(200, { access_token: 'token', expires_in: 599, token_type: 'Bearer' });
    }
    const { pathname } = new URL(String(input));
    if (init.method !== undefined && init.method !== 'GET') {
      writes.push(pathname.replace(V2, ''));
      if (loseNextWrite) {
        loseNextWrite = false;
        throw new Error('socket hang up');
      }
      const { refundAmount, amount } = JSON.parse(String(init.body ?? '{}')) as Record<string, Json>;
      // Long enough for a second click to arrive while the first one runs.
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (pathname === `${V2}/refunds/${REFUND_ID}/payments/retry`) {
        return json(202);
      }
      if (pathname.startsWith(`${V2}/claims/`)) {
        claimState = pathname.endsWith('/reject') ? 'REJECTED' : 'APPROVED';
        if (!pathname.endsWith('/accept')) {
          return json(200);
        }
      }
      refund = {
        id: REFUND_ID,
        amount: refundAmount ?? amount,
        paymentStatus: paysAs,
        updatedAt: new Date().toISOString(),
      };
      if (pathname === `${V2}/returns/${RETURN_ID}/accept`) {
        returnStatus = 'ACCEPTED';
        return json(200, { refundId: REFUND_ID });
      }
      return json(200, { refundId: REFUND_ID, status: 'PENDING' });
    }
    const held = refund;
    const returned: Json = {
      id: RETURN_ID,
      displayId: 'ZW-1',
      orderId: ORDER_ID,
      status: returnStatus,
      createdAt: '2026-12-10T10:00:00.000Z',
      description: 'Za małe',
      client: { firstName: 'Anna', lastName: 'Testowa', phoneNumber: BUYER_PHONE },
      orderLines: [unit],
    };
    switch (pathname) {
      case `${V1}/orders/${ORDER_ID}`:
        return json(200, ORDER);
      case `${V2}/returns`:
        return returnStatus === 'NEW' ? list(returned) : list();
      case `${V2}/orders/${ORDER_ID}/returns`:
        return list({ ...returned, returnReason: { id: 'reason-1', text: 'Zły rozmiar' } });
      case `${V2}/returns/${RETURN_ID}`:
        return json(200, {
          ...returned,
          refundId: held?.id ?? null,
          refundPaymentStatus: held?.paymentStatus ?? null,
          refundAmount: held?.amount ?? null,
        });
      case `${V2}/orders/${ORDER_ID}/claims/${CLAIM_ID}`:
        return json(200, {
          claimId: CLAIM_ID,
          displayId: 'RE-1',
          relatedOrder: { orderId: ORDER_ID },
          state: claimState,
          createdAt: '2026-12-10T10:00:00.000Z',
          claimant: { firstName: 'Anna', lastName: 'Testowa', phoneNumber: BUYER_PHONE },
          specification: {
            requestedResolution: claimWish,
            issueDescription: 'Podeszwa się odkleja',
            claimType: { id: 'type-1', description: 'Wada produktu' },
          },
          claimValue: pln(49.99),
          financialClaim: held === null ? null : { refundId: held.id },
          decisionDueDate: '2027-01-12T12:00:00.000Z',
          orderLines: [unit],
        });
      case '/inpsa/v2/dictionaries/claim-reject-reasons':
        return json(200, [{ id: 'reason-1', code: 'NO_DEFECT', description: 'Brak wady' }]);
      case `${V2}/refunds`:
        return held === null
          ? list()
          : list({
              id: held.id,
              orderId: ORDER_ID,
              status: 'ACCEPTED',
              updatedAt: held.updatedAt,
              refundAmount: held.amount,
              refundPaymentStatus: held.paymentStatus,
            });
      case `${V2}/refunds/${REFUND_ID}`:
        return held === null
          ? json(404)
          : json(200, {
              id: held.id,
              order: { orderId: ORDER_ID },
              status: 'ACCEPTED',
              updatedAt: held.updatedAt,
              refundAmount: held.amount,
              refundPaymentStatus: held.paymentStatus,
              paymentDeclinedReason:
                held.paymentStatus === 'DECLINED' ? 'MERCHANT_INSUFFICIENT_BALANCE' : null,
            });
      default:
        throw new Error(`Unexpected call to InPost: ${pathname}`);
    }
  }

  function get<T>(symbol: symbol): T {
    return harness.getApp().get<T>(symbol, { strict: false });
  }

  const post = (path: string, body: Json = {}): ReturnType<ReturnType<typeof harness.getHttp>['post']> =>
    harness.getHttp().post(`/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);

  const read = (path: string): ReturnType<ReturnType<typeof harness.getHttp>['get']> =>
    harness.getHttp().get(`/v1${path}`).set('Authorization', `Bearer ${token}`);

  async function connect(config: Json = {}): Promise<string> {
    const response = await post('/connections', {
      name: 'InPost Buy Stage',
      platformType: VONHALSKY_PLATFORM_TYPE,
      config: { environment: 'stage', organizationId: ORGANIZATION_ID, ...config },
      credentials: { clientId: 'client-id', clientSecret: 'client-secret' },
      orderSyncStart: { mode: 'now' },
    }).expect(201);
    connectionId = (response.body as { id: string }).id;
    await dataSource.query(
      `INSERT INTO products (id, name, "createdAt", "updatedAt") VALUES ('ol_product_vh', 'Buty', now(), now())`
    );
    await dataSource.query(
      `INSERT INTO product_variants (id, "productId", attributes, "createdAt", "updatedAt")
       VALUES ('ol_variant_vh', 'ol_product_vh', '{}'::jsonb, now(), now())`
    );
    await get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN).createMapping(
      CORE_ENTITY_TYPE.Offer,
      OFFER_ID,
      connectionId,
      'ol_variant_vh'
    );
    await syncOrder();
    const orderId = await get<IIdentifierMappingService>(
      IDENTIFIER_MAPPING_SERVICE_TOKEN
    ).getInternalId(CORE_ENTITY_TYPE.Order, ORDER_ID, connectionId);
    return orderId ?? '';
  }

  /** What the worker's order sync job does: the order first, then its refunds. */
  async function syncOrder(): Promise<void> {
    await get<IOrderIngestionService>(ORDER_INGESTION_SERVICE_TOKEN).syncOrderFromSource(
      connectionId,
      ORDER_ID
    );
    await get<IOrderRefundObservationService>(
      ORDER_REFUND_OBSERVATION_SERVICE_TOKEN
    ).observeSourceRefunds(connectionId, ORDER_ID);
  }

  async function syncReturn(externalReturnId = RETURN_ID): Promise<string> {
    await get<IReturnIngestionService>(RETURN_INGESTION_SERVICE_TOKEN).syncReturnFromSource(
      connectionId,
      externalReturnId
    );
    const [row] = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM returns WHERE "externalReturnId" = $1`,
      [externalReturnId]
    );
    return row.id;
  }

  const REFUND_BODY = { amount: '49.99', currency: 'PLN', reason: 'withdrawal' };

  const recordedRefunds = (): Promise<Array<{ amount: string; executedBy: string }>> =>
    dataSource.query(`SELECT amount, "executedBy" FROM refund_records`);

  it('should show the reason and the comment of the buyer, and store no contact data', async () => {
    await connect();
    const returnId = await syncReturn();
    const { body } = (await read(`/returns/${returnId}`).expect(200)) as { body: { lines: Json[] } };
    expect(body).toMatchObject({
      rawStatus: 'NEW',
      refundPaymentSupported: true,
      declineAvailability: { supported: true },
    });
    expect(JSON.stringify(body.lines)).toContain('Zły rozmiar');
    expect(JSON.stringify(body.lines)).toContain('Za małe');
    const [stored] = await dataSource.query<Json[]>(
      `SELECT to_jsonb(r) AS row, (SELECT jsonb_agg(l) FROM return_lines l) AS lines FROM returns r`
    );
    expect(JSON.stringify(stored)).not.toContain(BUYER_PHONE);
    expect(JSON.stringify(stored)).not.toContain('Testowa');
  });

  it('should send no refund while the switch is off', async () => {
    await connect();
    const returnId = await syncReturn();
    const sent = await post(`/returns/${returnId}/refund`, REFUND_BODY).expect(201);
    expect(sent.body).toMatchObject({ moneyMoved: false, refundRecordWritten: true });
    await post(`/returns/${returnId}/refund-payment/retry`).expect(409);
    expect(writes).toEqual([]);
  });

  it('should send one refund for two clicks at the same time', async () => {
    await connect({ refundsThroughInpost: true });
    const returnId = await syncReturn();
    const answers = await Promise.all([
      post(`/returns/${returnId}/refund`, REFUND_BODY),
      post(`/returns/${returnId}/refund`, REFUND_BODY),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(writes).toEqual([`/returns/${RETURN_ID}/accept`]);
    expect(await recordedRefunds()).toEqual([{ amount: '49.99', executedBy: 'refund_executor' }]);
  });

  it('should record a refund that it sent once, also when it reads the refund back', async () => {
    await connect({ refundsThroughInpost: true });
    const returnId = await syncReturn();
    await post(`/returns/${returnId}/refund`, REFUND_BODY).expect(201);
    expect(isRefundObservationEnabled()).toBe(true);
    await syncOrder();
    await syncReturn();
    expect(await recordedRefunds()).toHaveLength(1);
  });

  it('should refund a return recorded in OpenLinker through the order', async () => {
    const orderId = await connect({ refundsThroughInpost: true });
    const recorded = await post('/returns/record', {
      internalOrderId: orderId,
      sourceConnectionId: connectionId,
      lines: [{ name: 'Buty testowe 42', reason: 'withdrawal', quantityAdvised: 1 }],
    }).expect(201);
    const { returnId } = recorded.body as { returnId: string };
    await post(`/returns/${returnId}/refund`, REFUND_BODY).expect(201);
    expect(writes).toEqual([`/orders/${ORDER_ID}/refund`]);
    const payment = await read(`/returns/${returnId}/refund-payment`).expect(200);
    expect(payment.body).toMatchObject({ status: 'refunded', providerRefundId: REFUND_ID });
  });

  it('should keep a lost answer as unknown and not send the refund again', async () => {
    await connect({ refundsThroughInpost: true });
    const returnId = await syncReturn();
    loseNextWrite = true;
    const first = await post(`/returns/${returnId}/refund`, REFUND_BODY).expect(201);
    expect(first.body).toMatchObject({ moneyState: 'in_doubt', refundRecordWritten: false });
    const second = await post(`/returns/${returnId}/refund`, REFUND_BODY).expect(409);
    expect(second.body).toMatchObject({ reason: 'outstanding-in-doubt' });
    expect(writes).toHaveLength(1);
  });

  it('should retry a declined payment once for two clicks at the same time', async () => {
    paysAs = 'DECLINED';
    await connect({ refundsThroughInpost: true });
    const returnId = await syncReturn();
    await post(`/returns/${returnId}/refund`, REFUND_BODY).expect(201);
    expect((await read(`/returns/${returnId}/refund-payment`).expect(200)).body).toMatchObject({
      status: 'declined',
      retry: 'available',
      declineReason: 'MERCHANT_INSUFFICIENT_BALANCE',
    });

    const answers = await Promise.all([
      post(`/returns/${returnId}/refund-payment/retry`),
      post(`/returns/${returnId}/refund-payment/retry`),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([202, 409]);
    expect(writes).toEqual([
      `/returns/${RETURN_ID}/accept`,
      `/refunds/${REFUND_ID}/payments/retry`,
    ]);
    expect((await read(`/returns/${returnId}/refund-payment`)).body).toMatchObject({
      retry: 'sent',
    });
  });

  it('should find a refund made in the InPost panel without a change of the order', async () => {
    await connect();
    const feed = get<IOrderRefundFeedService>(ORDER_REFUND_FEED_SERVICE_TOKEN);
    await feed.pollSourceRefunds(connectionId, REFUND_CURSOR);
    refund = {
      id: REFUND_ID,
      amount: pln(99.98),
      paymentStatus: 'REFUNDED',
      updatedAt: new Date().toISOString(),
    };

    await expect(feed.pollSourceRefunds(connectionId, REFUND_CURSOR)).resolves.toMatchObject({
      reported: 1,
      enqueued: 1,
    });
    // No worker runs in this harness, so the test runs the queued order sync.
    await syncOrder();
    await syncOrder();
    expect(await recordedRefunds()).toEqual([
      { amount: '99.98', executedBy: 'operator_out_of_band' },
    ]);
  });

  describe('claims', () => {
    const syncClaim = (): Promise<string> => syncReturn(`claim:${ORDER_ID}:${CLAIM_ID}`);

    const decide = (id: string, body: Json): ReturnType<typeof post> =>
      post(`/returns/${id}/complaint/decision`, { message: 'Odpowiedź sprzedawcy', ...body });

    it('should pay a money claim once for two decisions at the same time', async () => {
      await connect({ refundsThroughInpost: true });
      const id = await syncClaim();
      expect((await read(`/returns/${id}`).expect(200)).body).toMatchObject({
        kind: 'complaint',
        complaint: { customerWants: 'refund', asksItemReturn: false },
      });
      const answers = await Promise.all([
        decide(id, { decision: 'refund' }),
        decide(id, { decision: 'refund' }),
      ]);
      expect(answers.filter(({ status }) => status < 300)).toHaveLength(1);
      expect(writes).toEqual([`/claims/${CLAIM_ID}/accept`]);

      await syncOrder();
      await syncOrder();
      expect(await recordedRefunds()).toEqual([
        { amount: '49.99', executedBy: 'operator_out_of_band' },
      ]);
    });

    it('should send no money for a claim while the switch is off', async () => {
      await connect();
      const id = await syncClaim();
      const refused = await decide(id, { decision: 'refund' });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(refused.body)).toContain('Send refunds to InPost');
      expect(writes).toEqual([]);
    });

    it('should accept a repair claim and refuse a second decision', async () => {
      claimWish = 'REPAIR';
      await connect();
      const id = await syncClaim();
      await decide(id, { decision: 'repair' }).expect((response) =>
        expect(response.status).toBeLessThan(300)
      );
      const second = await decide(id, { decision: 'reject', rejectReason: 'NO_DEFECT' });
      expect(second.status).toBeGreaterThanOrEqual(400);
      expect(writes).toEqual([`/claims/${CLAIM_ID}/accept-non-financial`]);
    });

    it.each(['REFUND', 'REPAIR'])('should reject a %s claim with a reason of InPost', async (wish) => {
      claimWish = wish;
      await connect();
      const id = await syncClaim();
      const reasons = await read(`/returns/${id}/complaint/reject-reasons`).expect(200);
      expect(reasons.body).toMatchObject({ choices: [{ code: 'NO_DEFECT', label: 'Brak wady' }] });
      await decide(id, { decision: 'reject', rejectReason: 'NO_DEFECT' }).expect((response) =>
        expect(response.status).toBeLessThan(300)
      );
      expect(writes).toEqual([`/claims/${CLAIM_ID}/reject`]);
    });

    it('should name the decision that somebody made in the InPost panel', async () => {
      await connect({ refundsThroughInpost: true });
      const id = await syncClaim();
      claimState = 'REJECTED';
      const refused = await decide(id, { decision: 'refund' });
      expect(JSON.stringify(refused.body)).toContain('allows only one');
      expect(writes).toEqual([]);
    });
  });
});
