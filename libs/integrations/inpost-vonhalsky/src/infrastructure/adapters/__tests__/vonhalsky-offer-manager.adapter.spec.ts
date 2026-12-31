/**
 * InPost Von Halsky Offer Manager Adapter - unit tests
 *
 * Runs through the plugin, with only the network replaced, so the wiring, the
 * login and the real HTTP client are part of every case.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import {
  isOfferLister,
  type OfferLister,
  type OfferManagerPort,
} from '@openlinker/core/listings';
import type { HostServices } from '@openlinker/plugin-sdk';

import { InMemoryPriceWriteRepository } from '../../../__tests__/in-memory-price-write.repository';
import { InMemoryStockWriteRepository } from '../../../__tests__/in-memory-stock-write.repository';
import {
  answer,
  API_URL,
  caught,
  connectionFixture,
  credentialsResolver,
  login,
  ORGANIZATION_ID,
  scriptedFetch,
  STAGE_ERRORS,
  type FetchMock,
} from '../../../__tests__/vonhalsky-test.helper';
import { createVonHalskyPlugin } from '../../../vonhalsky-plugin';
import { VonHalskyAuthFailureClassifierAdapter } from '../vonhalsky-auth-failure-classifier.adapter';
import { VonHalskyRetryClassifierAdapter } from '../vonhalsky-retry-classifier.adapter';

const OFFERS_URL = `${API_URL}/v1/organizations/${ORGANIZATION_ID}/offers`;
const OFFER_ID = '7d0f3f52-6c0e-4a0b-9f0b-0d2f8f1f0001';
const OFFER_URL = `${OFFERS_URL}/${OFFER_ID}`;

interface OfferRow {
  readonly offer: Record<string, unknown>;
  readonly metadata: Record<string, unknown>;
}

function offerRow(overrides: Record<string, unknown> = {}): OfferRow {
  return {
    metadata: {},
    offer: {
      id: OFFER_ID,
      status: 'PUBLISHED',
      externalId: 'REF-1',
      product: { name: 'Shoes', ean: '5904959447006', sku: 'SOMEBODY-ELSE' },
      stock: { quantity: 5, unit: 'PAIR' },
      price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '23%' },
      ...overrides,
    },
  };
}

function offerPage(data: unknown[], total?: number): Response {
  return answer(200, {
    data,
    ...(total === undefined ? {} : { page: { limit: 30, offset: 0, total } }),
  });
}

async function setup(
  ...script: Array<Response | Error>
): Promise<{ adapter: OfferManagerPort & OfferLister; fetchMock: FetchMock }> {
  const fetchMock = scriptedFetch(login(), ...script);
  const host = {
    credentialsResolver: credentialsResolver(),
    http: { forConnection: () => fetchMock },
  } as unknown as HostServices;
  const stockWrites = new InMemoryStockWriteRepository();
  const priceWrites = new InMemoryPriceWriteRepository();
  const adapter = await createVonHalskyPlugin({
    stockWrites: () => stockWrites,
    priceWrites: () => priceWrites,
  }).createCapabilityAdapter<OfferManagerPort>(
    connectionFixture(),
    'OfferManager',
    host,
  );
  if (!isOfferLister(adapter)) {
    throw new Error('The adapter cannot list offers');
  }
  return { adapter, fetchMock };
}

/** The API calls, without the login. */
function apiCalls(fetchMock: FetchMock): Array<{ method: string; url: string; init: RequestInit }> {
  return fetchMock.mock.calls
    .slice(1)
    .map(([url, init]) => ({ method: init.method ?? 'GET', url, init }));
}

describe('VonHalskyOfferManagerAdapter', () => {
  describe('listOffers', () => {
    it('should send the reference and the EAN of an offer, and never its SKU', async () => {
      const { adapter } = await setup(offerPage([offerRow()], 1));
      expect(await adapter.listOffers({ cursor: null, limit: 30 })).toEqual({
        items: [{ offerId: OFFER_ID, externalRef: 'REF-1', ean: '5904959447006' }],
        nextCursor: null,
      });
    });

    it('should return only the offers that can sell, now or later', async () => {
      const statuses = ['PUBLISHED', 'SOLDOUT', 'PENDING', 'CLOSED', 'REJECTED', 'SOMETHING_NEW'];
      const { adapter } = await setup(
        offerPage(statuses.map((status) => offerRow({ id: `id-${status}`, status })), 6),
      );
      const { items } = await adapter.listOffers({ cursor: null, limit: 30 });
      expect(items.map((item) => item.offerId)).toEqual(['id-PUBLISHED', 'id-SOLDOUT', 'id-PENDING']);
    });

    it('should ask for at most 30 offers, oldest first', async () => {
      const { adapter, fetchMock } = await setup(offerPage([], 0));
      await adapter.listOffers({ cursor: null, limit: 100 });
      expect(apiCalls(fetchMock)[0].url).toBe(`${OFFERS_URL}?limit=30&offset=0&sort=createdAt`);
    });

    it('should count the dropped and the unreadable offers in the next offset', async () => {
      const { adapter, fetchMock } = await setup(
        offerPage([offerRow(), offerRow({ status: 'CLOSED' }), { offer: { id: 'broken' } }], 4),
        offerPage([offerRow({ id: 'last' })], 4),
      );
      const first = await adapter.listOffers({ cursor: null, limit: 3 });
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).toMatch(/^[0-9a-z]+:3$/);

      const second = await adapter.listOffers({ cursor: first.nextCursor, limit: 3 });
      expect(second).toMatchObject({ items: [{ offerId: 'last' }], nextCursor: null });
      expect(apiCalls(fetchMock)[1].url).toContain('offset=3');
    });

    it('should give the pages of two scans different cursors', async () => {
      const { adapter } = await setup(offerPage([offerRow()], 2), offerPage([offerRow()], 2));
      const clock = jest.spyOn(Date, 'now');
      try {
        const start = Date.now();
        const first = await adapter.listOffers({ cursor: null, limit: 1 });
        clock.mockReturnValue(start + 60_000);
        const second = await adapter.listOffers({ cursor: null, limit: 1 });
        expect(first.nextCursor).not.toBe(second.nextCursor);
      } finally {
        clock.mockRestore();
      }
    });

    it('should keep the scan id through a scan', async () => {
      const { adapter } = await setup(offerPage([offerRow()], 90));
      const { nextCursor } = await adapter.listOffers({ cursor: 'abc:30', limit: 30 });
      expect(nextCursor).toBe('abc:31');
    });

    it('should decide by the page size when InPost sends no total', async () => {
      const { adapter } = await setup(offerPage([offerRow(), offerRow()]), offerPage([offerRow()]));
      expect((await adapter.listOffers({ cursor: 'abc:0', limit: 2 })).nextCursor).toBe('abc:2');
      expect((await adapter.listOffers({ cursor: 'abc:2', limit: 2 })).nextCursor).toBeNull();
    });

    it.each(['abc', 'ABC:1', 'a:1234567890'])('should start a new scan for the cursor %s', async (cursor) => {
      const { adapter, fetchMock } = await setup(offerPage([], 0));
      await adapter.listOffers({ cursor, limit: 30 });
      expect(new URL(apiCalls(fetchMock)[0].url).searchParams.get('offset')).toBe('0');
    });

    it('should end the scan on an empty page, whatever the total says', async () => {
      const { adapter } = await setup(offerPage([], 500));
      expect((await adapter.listOffers({ cursor: 'abc:30', limit: 30 })).nextCursor).toBeNull();
    });
  });

  describe('updateOfferQuantity', () => {
    it('should write the full quantity with the unit that the offer has', async () => {
      const { adapter, fetchMock } = await setup(answer(200, offerRow()), answer(200, offerRow()));
      await adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 0 });

      const [read, write] = apiCalls(fetchMock);
      expect(read).toMatchObject({ method: 'GET', url: OFFER_URL });
      expect(write).toMatchObject({ method: 'PATCH', url: OFFER_URL });
      expect(new Headers(write.init.headers).get('content-type')).toBe('application/merge-patch+json');
      expect(JSON.parse(write.init.body as string)).toEqual({ stock: { quantity: 0, unit: 'PAIR' } });
    });

    it('should not write when the offer does not exist', async () => {
      const { adapter, fetchMock } = await setup(answer(404, { errorCode: 'NOT_FOUND' }));
      const error = await caught(adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 3 }));
      expect(error).toMatchObject({ refusal: 'offer_not_found' });
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(true);
      expect(apiCalls(fetchMock)).toHaveLength(1);
    });

    it('should report a write that InPost refuses', async () => {
      const { adapter } = await setup(answer(200, offerRow()), answer(404));
      expect(
        await caught(adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 3 })),
      ).toMatchObject({ statusCode: 404 });
    });

    it.each([
      ['CLOSED', 'offer_closed'],
      ['REJECTED', 'offer_rejected'],
    ])('should not write to a %s offer', async (status, refusal) => {
      const { adapter, fetchMock } = await setup(answer(200, offerRow({ status })));
      expect(
        await caught(adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 3 })),
      ).toMatchObject({ refusal });
      expect(apiCalls(fetchMock)).toHaveLength(1);
    });

    it('should not guess a missing unit', async () => {
      const { adapter, fetchMock } = await setup(answer(200, offerRow({ stock: { quantity: 5 } })));
      expect(
        await caught(adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 3 })),
      ).toMatchObject({ name: 'VonHalskyUnreadableAnswerException' });
      expect(apiCalls(fetchMock)).toHaveLength(1);
    });

    it.each([
      ['a lost answer', new Error('socket hang up'), 'VonHalskyNetworkException'],
      ['a server error', answer(500), 'VonHalskyApiException'],
    ])('should leave a write with %s to a job retry, because it is absolute', async (_name, end, name) => {
      const { adapter } = await setup(answer(200, offerRow()), end);
      const error = await caught(adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 3 }));
      expect(error).toMatchObject({ name });
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(false);
    });

    it('should raise a lost login when InPost refuses the keys during a write', async () => {
      const { adapter } = await setup(STAGE_ERRORS.badToken(), STAGE_ERRORS.rejectedKeys());
      const error = await caught(adapter.updateOfferQuantity({ offerId: OFFER_ID, quantity: 3 }));
      expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(true);
      expect(new VonHalskyAuthFailureClassifierAdapter().isCredentialRejected(error)).toBe(true);
    });
  });
});
