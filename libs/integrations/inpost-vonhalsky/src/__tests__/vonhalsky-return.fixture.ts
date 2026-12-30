/**
 * InPost Von Halsky Return Fixtures
 *
 * Returns and refunds in the shape of InPost's specification 1.7.12. No return
 * was made on Stage yet, so these are not recorded answers. Every person,
 * email, phone and address is invented.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { OFFER_ID, pln } from './vonhalsky-order.fixture';
import {
  API_URL,
  answer,
  connectionFixture,
  credentialsResolver,
  login,
  ORGANIZATION_ID,
  TOKEN_URL,
} from './vonhalsky-test.helper';
import { createVonHalskyTokenStore } from '../infrastructure/http/vonhalsky-access-token.provider';
import { buildVonHalskyClient } from '../infrastructure/http/vonhalsky-client.builder';
import type { IVonHalskyHttpClient } from '../infrastructure/http/vonhalsky-http-client.interface';

type Json = Record<string, unknown>;

export const RETURN_ID = '6f1c1f0a-2f0b-4b5d-8d0a-0e6a4b2c0001';
export const REFUND_ID = '423e4567-e89b-42d3-a456-426614174003';
export const BUYER_EMAIL = 'anna.testowa@example.com';

export function returnedUnit(price = 49.99, product: Json = {}): Json {
  return {
    offer: {
      offerId: OFFER_ID,
      price: pln(price),
      product: { name: 'Buty testowe 42', ...product },
    },
  };
}

const BUYER: Json = {
  client: {
    firstName: 'Anna',
    lastName: 'Testowa',
    email: BUYER_EMAIL,
    phoneNumber: '+48500100200',
  },
};

/** A row of `GET /returns` and of `GET /orders/{id}/returns`: the reason, no refund. */
export function returnRow(overrides: Json = {}): Json {
  return {
    ...BUYER,
    id: RETURN_ID,
    displayId: 'ZW-1',
    orderId: 'VH-1001',
    status: 'NEW',
    createdAt: '2026-12-29T12:00:00.000Z',
    description: 'Za małe, proszę o zwrot',
    returnReason: { id: 'reason-1', text: 'Zły rozmiar' },
    returnMethod: 'APM',
    trackingNumber: '620000000000000000000001',
    originalTrackingNumber: '620000000000000000000000',
    orderLines: [returnedUnit()],
    ...overrides,
  };
}

/** `GET /returns/{id}`: the refund, no reason. */
export function returnDetail(overrides: Json = {}): Json {
  const row = returnRow();
  delete row.returnReason;
  return {
    ...row,
    deliveredAt: null,
    expiresAt: '2027-01-12T12:00:00.000Z',
    refundId: null,
    refundPaymentStatus: null,
    refundAmount: null,
    ...overrides,
  };
}

/** `GET /refunds/{id}`: the order is nested, and a declined payment has its reason. */
export function refundDetail(overrides: Json = {}): Json {
  return {
    id: REFUND_ID,
    status: 'ACCEPTED',
    dateSubmitted: '2026-12-29T13:00:00.000Z',
    updatedAt: '2026-12-29T13:00:10.000Z',
    order: { orderId: 'VH-1001' },
    refundAmount: pln(49.99),
    refundPaymentStatus: 'REFUNDED',
    paymentDeclinedReason: null,
    ...overrides,
  };
}

export const listOf = (...items: Json[]): Response =>
  answer(200, { items, page: { limit: 30, offset: 0, total: items.length } });

export interface RoutedInpost {
  readonly client: IVonHalskyHttpClient;
  /** `METHOD path?query` of every call after the login. */
  readonly calls: string[];
  /** The writes only, with their bodies. */
  readonly writes: Array<{ readonly call: string; readonly body: unknown }>;
}

type Script = Response | Error;

/**
 * Answers by route, `METHOD path` without the query. The last answer of a route
 * repeats. A route that is not listed fails the test.
 */
export async function routedInpost(
  routes: Readonly<Record<string, Script | readonly Script[]>>,
): Promise<RoutedInpost> {
  const queues = new Map(
    Object.entries(routes).map(([route, script]) => [
      route,
      Array.isArray(script) ? [...(script as readonly Script[])] : [script as Script],
    ]),
  );
  const calls: string[] = [];
  const writes: Array<{ call: string; body: unknown }> = [];
  const apiPath = new URL(API_URL).pathname;
  const fetchMock = (url: string, init: RequestInit): Promise<Response> => {
    if (url === TOKEN_URL) {
      return Promise.resolve(login());
    }
    const { pathname, search } = new URL(url);
    const path = pathname
      .replace(apiPath, '')
      .replace(`/organizations/${ORGANIZATION_ID}`, '');
    const method = init.method ?? 'GET';
    calls.push(`${method} ${path}${decodeURIComponent(search)}`);
    if (method !== 'GET') {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      writes.push({ call: `${method} ${path}`, body });
    }
    const queue = queues.get(`${method} ${path}`);
    if (queue === undefined) {
      return Promise.reject(new Error(`Unexpected request: ${method} ${path}`));
    }
    const next = queue.length > 1 ? (queue.shift() as Script) : queue[0];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next.clone());
  };
  const { client } = await buildVonHalskyClient(
    connectionFixture(),
    credentialsResolver(),
    fetchMock as unknown as Parameters<typeof buildVonHalskyClient>[2],
    createVonHalskyTokenStore(),
    { readRetryDelaysMs: [] },
  );
  return { client, calls, writes };
}
