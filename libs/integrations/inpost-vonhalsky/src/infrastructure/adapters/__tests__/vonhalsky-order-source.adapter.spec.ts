/**
 * InPost Von Halsky Order Source Adapter - unit tests
 *
 * The real client and login run. Only the network is replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import { OrderSyncStartUnavailableError } from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import {
  lockerOrder,
  pln,
  programLine,
  refundRow,
} from '../../../__tests__/vonhalsky-order.fixture';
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
import { createVonHalskyTokenStore } from '../../http/vonhalsky-access-token.provider';
import { buildVonHalskyClient } from '../../http/vonhalsky-client.builder';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';
import { VonHalskyRetryClassifierAdapter } from '../vonhalsky-retry-classifier.adapter';

const ORDERS_URL = `${API_URL}/v1/organizations/${ORGANIZATION_ID}/orders`;
const REFUNDS_URL = `${API_URL}/v2/organizations/${ORGANIZATION_ID}/refunds`;
const NOW = '2026-12-29T12:00:00.000Z';
const REST = '2026-12-29T11:45:00.000Z';

type Json = Record<string, unknown>;

const at = (second: number): string =>
  new Date(Date.parse('2026-12-29T09:00:00.000Z') + second * 1_000).toISOString();

const row = (second: number, overrides: Json = {}): Json =>
  lockerOrder({
    id: `VH-${second}`,
    createdAt: at(second),
    updatedAt: at(second),
    ...overrides,
  });

const rows = (from: number, to: number): Json[] =>
  Array.from({ length: to - from + 1 }, (_, index) => row(from + index));

const page = (data: Json[], total?: number): Response =>
  answer(200, { data, ...(total === undefined ? {} : { page: { limit: 30, offset: 0, total } }) });

const refundPage = (...items: Json[]): Response =>
  answer(200, { items, page: { limit: 30, offset: 0, total: items.length } });

async function setup(
  ...script: Array<Response | Error>
): Promise<{ adapter: VonHalskyOrderSourceAdapter; fetchMock: FetchMock }> {
  const fetchMock = scriptedFetch(login(), ...script);
  const { client } = await buildVonHalskyClient(
    connectionFixture(),
    credentialsResolver(),
    fetchMock as unknown as typeof fetch,
    createVonHalskyTokenStore(),
    { readRetryDelaysMs: [] },
  );
  const adapter = new VonHalskyOrderSourceAdapter(
    'connection-1',
    ORGANIZATION_ID,
    client,
    () => new Date(NOW),
  );
  return { adapter, fetchMock };
}

/** The query of every call after the login. */
function queries(fetchMock: FetchMock): Json[] {
  return fetchMock.mock.calls
    .slice(1)
    .map(([url]) => Object.fromEntries(new URL(url).searchParams.entries()));
}

describe('VonHalskyOrderSourceAdapter', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('listOrderFeed', () => {
    it('should read a window by last change and start the next one 15 minutes back', async () => {
      const { adapter, fetchMock } = await setup(page([row(1), row(2)], 2));
      const feed = await adapter.listOrderFeed({ fromCursor: at(0), limit: 90 });
      expect(fetchMock.mock.calls[1][0].split('?')[0]).toBe(ORDERS_URL);
      expect(queries(fetchMock)).toEqual([
        { sort: 'updatedAt', limit: '30', offset: '0', updatedAtGte: at(0) },
      ]);
      expect(feed.items).toEqual([
        { externalOrderId: 'VH-1', eventType: 'created', occurredAt: at(1), eventKey: `VH-1:${at(1)}` },
        { externalOrderId: 'VH-2', eventType: 'created', occurredAt: at(2), eventKey: `VH-2:${at(2)}` },
      ]);
      expect(feed.nextCursor).toBe(REST);
    });

    it('should give a replayed poll the same keys', async () => {
      const { adapter } = await setup(page([row(1)], 1), page([row(1)], 1));
      const input = { fromCursor: at(0), limit: 90 };
      const first = await adapter.listOrderFeed(input);
      expect(await adapter.listOrderFeed(input)).toEqual(first);
    });

    it('should read every order of a long window once, and drop the row that both pages hold', async () => {
      const { adapter, fetchMock } = await setup(page(rows(1, 30), 40), page(rows(30, 40), 11));
      const feed = await adapter.listOrderFeed({ fromCursor: null, limit: 90 });
      expect(queries(fetchMock)).toEqual([
        { sort: 'updatedAt', limit: '30', offset: '0' },
        { sort: 'updatedAt', limit: '30', offset: '0', updatedAtGte: at(30) },
      ]);
      expect(feed.items.map((item) => item.externalOrderId)).toEqual(
        rows(1, 40).map((order) => order.id),
      );
      expect(feed.nextCursor).toBe(REST);
    });

    it('should resume a walk that one poll did not finish', async () => {
      const { adapter, fetchMock } = await setup(page(rows(1, 30), 31), page(rows(30, 31), 2));
      const first = await adapter.listOrderFeed({ fromCursor: at(0), limit: 30 });
      expect(first.nextCursor).toBe(`${at(0)}|${at(30)}|0`);
      const second = await adapter.listOrderFeed({ fromCursor: first.nextCursor, limit: 30 });
      expect(queries(fetchMock)[1]).toMatchObject({ updatedAtGte: at(30), offset: '0' });
      expect(second.items.map((item) => item.externalOrderId)).toEqual(['VH-30', 'VH-31']);
      expect(second.nextCursor).toBe(REST);
    });

    it('should not lose an unread order when a read one changes during the walk', async () => {
      const changed = row(5, { updatedAt: at(60) });
      const { adapter } = await setup(page(rows(1, 30), 32), page([...rows(30, 32), changed], 4));
      const feed = await adapter.listOrderFeed({ fromCursor: null, limit: 90 });
      expect(feed.items.map((item) => item.eventKey)).toEqual([
        ...rows(1, 32).map((order) => `${String(order.id)}:${String(order.updatedAt)}`),
        `VH-5:${at(60)}`,
      ]);
    });

    it('should page by offset while a whole page changed at one instant', async () => {
      const same = (from: number, to: number): Json[] =>
        rows(from, to).map((order) => ({ ...order, updatedAt: at(99) }));
      const { adapter, fetchMock } = await setup(
        page(same(1, 30), 45),
        page(same(1, 30), 45),
        page(same(31, 45), 45),
      );
      const feed = await adapter.listOrderFeed({ fromCursor: null, limit: 90 });
      expect(queries(fetchMock).map((query) => query.offset)).toEqual(['0', '0', '30']);
      expect(feed.items).toHaveLength(45);
    });

    it('should use the purchase date when InPost sends no change date', async () => {
      const { adapter } = await setup(page([row(1, { updatedAt: null })]));
      const { items } = await adapter.listOrderFeed({ fromCursor: null, limit: 90 });
      expect(items).toMatchObject([{ occurredAt: at(1), eventType: 'created' }]);
    });

    it('should ingest accepted orders, report closed ones and leave the others out', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { adapter } = await setup(
        page([
          row(1, { updatedAt: at(9) }),
          row(2, { status: 'REFUSED' }),
          row(3, { status: 'REJECTED' }),
          row(4, { status: 'CANCELED' }),
          row(5, { status: 'CREATED' }),
          row(6, { status: 'UNKNOWN' }),
          row(7, { status: 'PACKED' }),
        ]),
      );
      const { items } = await adapter.listOrderFeed({ fromCursor: null, limit: 90 });
      expect(items.map((item) => [item.externalOrderId, item.eventType])).toEqual([
        ['VH-1', 'updated'],
        ['VH-2', 'cancelled'],
        ['VH-3', 'cancelled'],
        ['VH-4', 'cancelled'],
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('"PACKED"');
    });

    it('should return only the event types that core asked for', async () => {
      const { adapter } = await setup(page([row(1), row(2, { status: 'CANCELED' })]));
      const feed = await adapter.listOrderFeed({
        fromCursor: null,
        limit: 90,
        eventTypes: ['cancelled'],
      });
      expect(feed.items.map((item) => item.externalOrderId)).toEqual(['VH-2']);
    });

    it('should report a row that it cannot read and keep the others', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { adapter } = await setup(page([row(1), { id: 'VH-BROKEN', status: 'ACCEPTED' }], 2));
      const { items } = await adapter.listOrderFeed({ fromCursor: null, limit: 90 });
      expect(items.map((item) => item.externalOrderId)).toEqual(['VH-1']);
      expect(error.mock.calls[0][0]).toContain('orderId=VH-BROKEN');
    });

    it('should not read the history when the saved position is broken', async () => {
      const { adapter, fetchMock } = await setup();
      const error = await caught(adapter.listOrderFeed({ fromCursor: 'broken', limit: 90 }));
      expect(error).toBeInstanceOf(OrderSyncStartUnavailableError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should fail when the list cannot be read, so that the position stays', async () => {
      const { adapter } = await setup(answer(200, { message: 'maintenance' }));
      await expect(adapter.listOrderFeed({ fromCursor: at(0), limit: 90 })).rejects.toThrow('cannot be read');
    });
  });

  describe('start of sync', () => {
    it('should start after the newest order', async () => {
      const { adapter, fetchMock } = await setup(page([row(5)], 12));
      expect(await adapter.headCursor()).toBe('2026-12-29T09:00:05.001Z');
      expect(queries(fetchMock)).toEqual([{ sort: '-updatedAt', limit: '1', offset: '0' }]);
    });

    it('should fail rather than guess when the newest order has no date', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { adapter } = await setup(page([{ id: 'VH-1', status: 'ACCEPTED' }], 1));
      await expect(adapter.headCursor()).rejects.toThrow('no usable date');
    });

    it('should start a chosen day at midnight in Warsaw', async () => {
      const { adapter } = await setup();
      expect(await adapter.cursorForDate('2026-12-01')).toBe('2026-11-30T23:00:00.000Z');
    });
  });

  describe('listOrdersInWindow', () => {
    it('should stop at the end of the window, because InPost cannot filter by it', async () => {
      const day = (n: number): Json =>
        row(n, { createdAt: `2026-12-0${n}T10:00:00.000Z`, updatedAt: `2026-12-09T10:00:00.000Z` });
      const { adapter, fetchMock } = await setup(page([day(1), day(2), day(3), day(4)], 200));
      const result = await adapter.listOrdersInWindow({
        from: '2026-12-02',
        to: '2026-12-03',
        direction: 'oldest-first',
        cursor: null,
        limit: 100,
      });
      expect(queries(fetchMock)).toEqual([
        { sort: 'createdAt', limit: '30', offset: '0', updatedAtGte: '2026-12-01T23:00:00.000Z' },
      ]);
      expect(result).toMatchObject({ done: true, nextCursor: null });
      expect(result.items.map((item) => item.externalOrderId)).toEqual(['VH-2', 'VH-3']);
      expect(result.items[0].eventKey).toBe('VH-2:2026-12-09T10:00:00.000Z');
    });

    it('should hand over after 40 pages without an order in the window', async () => {
      const { adapter, fetchMock } = await setup(
        ...Array.from({ length: 40 }, () => page(rows(1, 30), 5_000)),
      );
      const result = await adapter.listOrdersInWindow({
        to: '2026-01-31',
        direction: 'newest-first',
        cursor: null,
        limit: 100,
      });
      expect(result).toEqual({ items: [], nextCursor: '1200', done: false });
      expect(fetchMock).toHaveBeenCalledTimes(41);
    });
  });

  describe('getOrder', () => {
    it('should read one order', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { adapter, fetchMock } = await setup(answer(200, lockerOrder()));
      const order = await adapter.getOrder({ externalOrderId: 'VH-1001' });
      expect(fetchMock.mock.calls[1][0]).toBe(`${ORDERS_URL}/VH-1001`);
      expect(order).toMatchObject({ externalOrderId: 'VH-1001', status: 'processing' });
      expect(warn).not.toHaveBeenCalled();
    });

    it('should warn when the parts do not add up to the total, without buyer data', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { adapter } = await setup(answer(200, lockerOrder({ finalPrice: pln(55) })));
      expect((await adapter.getOrder({ externalOrderId: 'VH-1001' })).totals.total).toBe(55);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('-4.98 PLN');
      expect(warn.mock.calls[0][0]).not.toMatch(/Testowa|@/);
      expect(warn.mock.calls[0][0]).not.toContain('InPost share');
    });

    it('should name the InPost share of the price program when the gap equals it', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      // The total counts the InPost share of 6.00, the line does not.
      const order = lockerOrder({ orderLines: [programLine()], finalPrice: pln(55.98) });
      const { adapter } = await setup(answer(200, order));
      expect((await adapter.getOrder({ externalOrderId: 'VH-1001' })).items[0].price).toBe(39.99);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('difference: 6.00 PLN');
      expect(warn.mock.calls[0][0]).toContain('InPost share of the price program discount (6.00 PLN)');
    });

    it('should not warn about a program order whose parts add up', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const order = lockerOrder({ orderLines: [programLine()], finalPrice: pln(49.98) });
      const { adapter } = await setup(answer(200, order));
      await adapter.getOrder({ externalOrderId: 'VH-1001' });
      expect(warn).not.toHaveBeenCalled();
    });
  });

  it('should offer the delivery methods that InPost lists', async () => {
    const { adapter, fetchMock } = await setup(
      answer(200, [
        { code: 'COURIER', name: 'Kurier' },
        { code: 'APM', name: null },
        { code: 'UNKNOWN', name: 'Inne' },
      ]),
    );
    expect(await adapter.listDeliveryMethods()).toEqual([
      { value: 'APM', label: 'Paczkomat InPost' },
      { value: 'COURIER', label: 'Kurier' },
    ]);
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/v2/orders/delivery-methods`);
  });

  it('should offer the statuses and payment types that an order can carry', async () => {
    const { adapter } = await setup();
    expect((await adapter.listOrderStatuses()).map((option) => option.value)).toContain('ACCEPTED');
    const payments = (await adapter.listPaymentMethods()).map((option) => option.value);
    expect(payments).toContain('CASH_ON_DELIVERY');
    expect(payments).not.toContain('UNKNOWN');
  });

  describe('refunds', () => {
    it('should list the settled refunds of the order only', async () => {
      const { adapter, fetchMock } = await setup(
        refundPage(
          refundRow(),
          refundRow({ id: 'r-2', refundPaymentStatus: 'NEW' }),
          refundRow({ id: 'r-3', orderId: 'VH-OTHER' }),
        ),
      );
      const refunds = await adapter.listRefunds({ externalOrderId: 'VH-1001' });
      expect(refunds).toMatchObject([{ amount: '59.98', currency: 'PLN' }]);
      expect(fetchMock.mock.calls[1][0].split('?')[0]).toBe(REFUNDS_URL);
      expect(queries(fetchMock)).toEqual([{ orderId: 'VH-1001', limit: '30', offset: '0' }]);
    });

    it('should count a refund once when two pages show it', async () => {
      const first = Array.from({ length: 30 }, (_, index) => refundRow({ id: `r-${index}` }));
      const { adapter } = await setup(refundPage(...first), refundPage(refundRow({ id: 'r-29' })));
      expect(await adapter.listRefunds({ externalOrderId: 'VH-1001' })).toHaveLength(30);
    });

    it('should stop when the refund list does not end', async () => {
      const full = Array.from({ length: 30 }, (_, index) => refundRow({ id: `r-${index}` }));
      const { adapter } = await setup(...Array.from({ length: 10 }, () => refundPage(...full)));
      await expect(adapter.listRefunds({ externalOrderId: 'VH-1001' })).rejects.toThrow('does not end');
    });

    it.each([
      ['a refund that went back', [refundRow()], { allowed: true }],
      [
        'a running refund',
        [refundRow({ refundPaymentStatus: 'NEW' })],
        { allowed: false, reason: 'refund-in-progress' },
      ],
      ['no refund', [], { allowed: false, reason: 'refund-required' }],
      [
        'a refund of another order',
        [refundRow({ orderId: 'VH-OTHER' })],
        { allowed: false, reason: 'refund-required' },
      ],
    ])('should answer a cancel from %s', async (_name, refunds, expected) => {
      const { adapter } = await setup(answer(200, lockerOrder()), refundPage(...refunds));
      expect(await adapter.checkOrderCancel({ externalOrderId: 'VH-1001' })).toEqual(expected);
    });

    it.each([
      ['InPost does not answer', new Error('socket hang up')],
      ['the list is not a list', answer(200, {})],
      ['a refund cannot be read', refundPage(refundRow({ refundPaymentStatus: 'SETTLING' }))],
      [
        'a settled refund does not say which order it is for',
        refundPage(refundRow({ orderId: null }), refundRow({ id: 'r-2', orderId: 'VH-OTHER' })),
      ],
      ['the scope is missing', STAGE_ERRORS.missingScope()],
    ])('should not answer a cancel when %s', async (_name, refunds) => {
      const { adapter } = await setup(answer(200, lockerOrder()), refunds);
      await expect(adapter.checkOrderCancel({ externalOrderId: 'VH-1001' })).rejects.toThrow();
    });
  });

  it('should leave an order that InPost does not know to a job that ends', async () => {
    const { adapter } = await setup(answer(404, { errorCode: 'NOT_FOUND' }));
    const error = await caught(adapter.getOrder({ externalOrderId: 'VH-404' }));
    expect(error).toMatchObject({ statusCode: 404 });
    expect(new VonHalskyRetryClassifierAdapter().isNonRetryable(error)).toBe(true);
  });
});
