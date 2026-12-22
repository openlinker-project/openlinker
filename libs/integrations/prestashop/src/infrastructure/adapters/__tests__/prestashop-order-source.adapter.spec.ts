/**
 * PrestaShop Order Source Adapter Tests
 *
 * Unit tests for PrestashopOrderSourceAdapter post-#328 port reshape.
 * Covers cursor-based `listOrderFeed` and `getOrder({externalOrderId})`
 * against the neutral OrderSourcePort surface.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/__tests__
 */
import {
  checkPaymentFactsConsistency,
  diffOrderAmendment,
  OrderSyncStartUnavailableError,
} from '@openlinker/core/orders';
import { PrestashopOrderSourceAdapter } from '../prestashop-order-source.adapter';
import { DEFAULT_INSTALL_ORDER_STATES } from '../../../__tests__/fixtures/prestashop-order-states.fixture';
import { createMockHttpClient } from '../../../__tests__/mocks/mock-http-client.factory';
import { createTestConnection } from '../../../__tests__/fixtures/connection.fixture';
import { PrestashopOrderMapper } from '../../mappers/prestashop-order.mapper';
import {
  PrestashopApiException,
  PrestashopAuthenticationException,
  PrestashopCurrencyUnknownException,
  PrestashopResourceNotFoundException,
  PrestashopTruncatedReadException,
} from '@openlinker/integrations-prestashop';
import type {
  PrestashopOrder,
  PrestashopOrderRow,
} from '../../mappers/prestashop.mapper.interface';
import type { IPrestashopWebserviceClient } from '../../http/prestashop-webservice.client.interface';
import type { PrestashopOrderCurrencyResolver } from '../../provisioners/prestashop-order-currency.resolver';
import { PrestashopOrderFeedCapabilityCache } from '../../provisioners/prestashop-order-feed-capability.cache';

/**
 * Stub order-currency resolver (#2277). The adapter's own contract is "ask the
 * resolver, put the answer on `totals`" - the resolution CHAIN is the
 * resolver's own contract and is covered in its dedicated spec. Stubbing it
 * here also keeps the WebService call counts these tests assert on describing
 * hydration only.
 */
function createStubCurrencyResolver(
  iso = 'PLN'
): jest.Mocked<Pick<PrestashopOrderCurrencyResolver, 'resolveOrderCurrencyIso'>> {
  return {
    resolveOrderCurrencyIso: jest.fn().mockResolvedValue(iso),
  } as unknown as jest.Mocked<Pick<PrestashopOrderCurrencyResolver, 'resolveOrderCurrencyIso'>>;
}

/**
 * The adapter reads the shop's own `order_states` before it reads any order
 * page (#2607), so the state read is answered by the harness rather than by
 * whatever a test scripts for `orders`. Without this, every
 * `mockResolvedValueOnce(orders)` in this file would have its queue consumed by
 * the state read.
 */
/** Flipped by the buyer-note describe so its own scripted thread reads reach the mock. */
const serveThreads = { enabled: false };

function serveOrderStates(client: jest.Mocked<IPrestashopWebserviceClient>): void {
  let listResources = client.listResources;
  const wrap = (inner: jest.Mock): jest.Mock =>
    jest.fn((resource: string, ...rest: unknown[]) =>
      resource === 'order_states'
        ? Promise.resolve([...DEFAULT_INSTALL_ORDER_STATES])
        : resource === 'customer_threads' && !serveThreads.enabled
          ? // The buyer-note read (#3538) is bookkeeping for every test that is not
            // about it: an order with no thread, i.e. "the buyer wrote nothing".
            Promise.resolve([])
          : (inner as (...args: unknown[]) => unknown)(resource, ...rest)
    ) as unknown as jest.Mock;
  listResources = wrap(listResources as unknown as jest.Mock) as typeof listResources;
  Object.defineProperty(client, 'listResources', {
    configurable: true,
    get: () => listResources,
    set: (next: jest.Mock) => {
      listResources = wrap(next) as typeof listResources;
    },
  });
}

/**
 * The `order_states` read is bookkeeping, not the read a test is about (#2607).
 * Assertions on how many pages the adapter fetched count only the rest.
 */
function listCallsExcludingStates(client: jest.Mocked<IPrestashopWebserviceClient>): unknown[][] {
  const calls = (client.listResources as unknown as jest.Mock<unknown, unknown[]>).mock.calls;
  return calls.filter((call) => call[0] !== 'order_states' && call[0] !== 'customer_threads');
}

describe('PrestashopOrderSourceAdapter', () => {
  let adapter: PrestashopOrderSourceAdapter;
  let mockHttpClient: jest.Mocked<IPrestashopWebserviceClient>;
  let connection: ReturnType<typeof createTestConnection>;
  let orderMapper: PrestashopOrderMapper;
  let currencyResolver: ReturnType<typeof createStubCurrencyResolver>;

  beforeEach(() => {
    mockHttpClient = createMockHttpClient();
    serveOrderStates(mockHttpClient);
    connection = createTestConnection();
    orderMapper = new PrestashopOrderMapper();
    currencyResolver = createStubCurrencyResolver();
    adapter = new PrestashopOrderSourceAdapter(
      mockHttpClient,
      orderMapper,
      connection,
      currencyResolver as unknown as PrestashopOrderCurrencyResolver
    );
  });

  describe('listOrderFeed', () => {
    it('should return feed items with a monotonic cursor advance', async () => {
      const orders: PrestashopOrder[] = [
        {
          id: '1',
          reference: 'ORDER-1',
          date_add: '2024-01-01 10:00:00',
          date_upd: '2024-01-01 10:00:00',
        },
        {
          id: '2',
          reference: 'ORDER-2',
          date_add: '2024-01-02 09:00:00',
          date_upd: '2024-01-02 11:00:00',
        },
      ];
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toMatchObject({
        externalOrderId: '1',
        eventType: 'created',
        occurredAt: '2024-01-01 10:00:00',
      });
      expect(result.items[1]).toMatchObject({
        externalOrderId: '2',
        eventType: 'updated',
        occurredAt: '2024-01-02 11:00:00',
      });
      expect(result.nextCursor).toBe('2024-01-02 11:00:00|2');
    });

    it('should return input cursor unchanged when the feed is empty', async () => {
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);
      const result = await adapter.listOrderFeed({ fromCursor: '2024-01-01 00:00:00', limit: 10 });
      expect(result.items).toHaveLength(0);
      // Normalised to the one wire format, and never behind the input position.
      expect(result.nextCursor).toBe('2024-01-01 00:00:00|0');
    });

    it('should filter items by requested eventTypes', async () => {
      const orders: PrestashopOrder[] = [
        { id: '1', date_add: '2024-01-01 10:00:00', date_upd: '2024-01-01 10:00:00' },
        { id: '2', date_add: '2024-01-01 10:00:00', date_upd: '2024-01-02 12:00:00' },
      ];
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

      const result = await adapter.listOrderFeed({
        fromCursor: null,
        limit: 10,
        eventTypes: ['updated'],
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].externalOrderId).toBe('2');
    });

    it('should advance cursor past filtered-out items so a page of non-matching events is not re-fetched', async () => {
      const orders: PrestashopOrder[] = [
        { id: '1', date_add: '2024-01-01 10:00:00', date_upd: '2024-01-01 10:00:00' },
        { id: '2', date_add: '2024-01-02 09:00:00', date_upd: '2024-01-02 12:00:00' },
      ];
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

      // Filter excludes every order on the page, but the cursor must still
      // advance to the max observed `date_upd` so the next call does not loop.
      const result = await adapter.listOrderFeed({
        fromCursor: '2024-01-01 00:00:00',
        limit: 10,
        eventTypes: ['cancelled'],
      });

      expect(result.items).toHaveLength(0);
      expect(result.nextCursor).toBe('2024-01-02 12:00:00|2');
    });

    describe('keyset cursor over (date_upd, id) (#2605)', () => {
      it('should sort by date_upd then id and bound date_upd by the shop own wall clock', async () => {
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

        await adapter.listOrderFeed({ fromCursor: '2024-01-01 10:00:00|4', limit: 50 });

        expect(mockHttpClient.listResources).toHaveBeenCalledWith(
          'orders',
          {
            // One second back, so the cursor own second stays in range - the
            // WebService has no `>=`.
            updatedAfter: '2024-01-01 09:59:59',
            sort: ['date_upd_ASC', 'id_ASC'],
          },
          50,
          0
        );
      });

      it('should not skip an order sharing the cursor second with a higher id', async () => {
        // The three orders were all updated in the same second; the previous poll
        // stopped at id 1, so 2 and 3 must still arrive.
        const orders: PrestashopOrder[] = [
          { id: '1', date_add: '2024-05-01 08:00:00', date_upd: '2024-05-01 08:00:00' },
          { id: '2', date_add: '2024-05-01 08:00:00', date_upd: '2024-05-01 08:00:00' },
          { id: '3', date_add: '2024-05-01 08:00:00', date_upd: '2024-05-01 08:00:00' },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({
          fromCursor: '2024-05-01 08:00:00|1',
          limit: 10,
        });

        expect(result.items.map((i) => i.externalOrderId)).toEqual(['2', '3']);
        expect(result.nextCursor).toBe('2024-05-01 08:00:00|3');
      });

      it('should widen the window when a full read was already consumed', async () => {
        const row = (id: string): PrestashopOrder => ({
          id,
          date_add: '2024-05-01 08:00:00',
          date_upd: '2024-05-01 08:00:00',
        });
        mockHttpClient.listResources = jest
          .fn()
          .mockResolvedValueOnce([row('1'), row('2')])
          .mockResolvedValueOnce([row('1'), row('2'), row('3')]);

        const result = await adapter.listOrderFeed({
          fromCursor: '2024-05-01 08:00:00|2',
          limit: 2,
        });

        expect(listCallsExcludingStates(mockHttpClient)).toHaveLength(2);
        // The window grows from the start of the result set; the offset stays 0
        // so a row shifting during the drain cannot slip past a page boundary.
        expect(mockHttpClient.listResources).toHaveBeenLastCalledWith(
          'orders',
          expect.anything(),
          4,
          0
        );
        expect(result.items.map((i) => i.externalOrderId)).toEqual(['3']);
        expect(result.nextCursor).toBe('2024-05-01 08:00:00|3');
      });

      it('should not drop a row when a concurrent update shifts the result set mid-drain', async () => {
        // Under offset paging this lost order 4 for good: order 1 is bumped out
        // of the window while the drain is in progress, every later row shifts
        // down one position, and the second page started past order 4 - which
        // then sorted behind the advanced cursor and was never read again.
        const row = (id: string): PrestashopOrder => ({
          id,
          date_add: '2024-05-01 08:00:00',
          date_upd: '2024-05-01 08:00:00',
        });
        mockHttpClient.listResources = jest
          .fn()
          .mockResolvedValueOnce([row('1'), row('2'), row('3')])
          // Order 1 was updated between the two reads, so it is no longer in
          // this second: the set the shop answers with is one row shorter.
          .mockResolvedValueOnce([row('2'), row('3'), row('4'), row('5')]);

        const result = await adapter.listOrderFeed({
          fromCursor: '2024-05-01 08:00:00|3',
          limit: 3,
        });

        expect(result.items.map((i) => i.externalOrderId)).toEqual(['4', '5']);
        expect(result.nextCursor).toBe('2024-05-01 08:00:00|5');
      });

      it('should never emit a cursor behind the input position', async () => {
        // A shop that ignores the sort hands back an older row last; the read
        // position must not follow it backwards.
        const orders: PrestashopOrder[] = [
          { id: '9', date_add: '2024-05-02 08:00:00', date_upd: '2024-05-02 08:00:00' },
          { id: '1', date_add: '2024-05-01 08:00:00', date_upd: '2024-05-01 08:00:00' },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

        expect(result.nextCursor).toBe('2024-05-02 08:00:00|9');
      });

      it('should throw on an unreadable non-empty cursor instead of restarting from the beginning', async () => {
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

        await expect(adapter.listOrderFeed({ fromCursor: 'garbage', limit: 10 })).rejects.toThrow(RangeError);
        expect(mockHttpClient.listResources).not.toHaveBeenCalled();
      });

      it('should read from the beginning when the cursor is empty or blank', async () => {
        mockHttpClient.listResources = jest.fn().mockResolvedValue([]);

        await adapter.listOrderFeed({ fromCursor: '  ', limit: 10 });

        expect(mockHttpClient.listResources).toHaveBeenCalledWith(
          'orders',
          { sort: ['date_upd_ASC', 'id_ASC'] },
          10,
          0
        );
      });

      it('should answer an empty feed in the keyset format, never the caller string', async () => {
        // One wire format on every path. A legacy bare timestamp answered in
        // its own shape gives core a mixed pair to compare, and its
        // monotonicity guard then reads the transition as unrecognised and
        // stops checking it (#2605 review).
        mockHttpClient.listResources = jest.fn().mockResolvedValue([]);

        const result = await adapter.listOrderFeed({
          fromCursor: '2024-05-01 08:00:00',
          limit: 10,
        });

        expect(result.items).toEqual([]);
        expect(result.nextCursor).toBe('2024-05-01 08:00:00|0');
      });

      it('should skip a row with no usable date_upd rather than stamping the worker clock', async () => {
        const orders: PrestashopOrder[] = [
          { id: '4', date_add: '2024-05-03 08:00:00' },
          { id: '5', date_add: '2024-05-03 08:00:00', date_upd: '2024-05-03 08:00:01' },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

        expect(result.items.map((i) => i.externalOrderId)).toEqual(['5']);
        expect(result.nextCursor).toBe('2024-05-03 08:00:01|5');
      });

      it('should return the same page whatever the container timezone is', async () => {
        const orders: PrestashopOrder[] = [
          { id: '6', date_add: '2024-05-04 08:00:00', date_upd: '2024-05-04 08:00:00' },
        ];
        const original = process.env.TZ;
        const runIn = async (tz: string): Promise<unknown> => {
          process.env.TZ = tz;
          mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);
          const result = await adapter.listOrderFeed({
            fromCursor: '2024-05-04 07:00:00|0',
            limit: 10,
          });
          return {
            call: listCallsExcludingStates(mockHttpClient)[0],
            cursor: result.nextCursor,
          };
        };

        try {
          expect(await runIn('UTC')).toEqual(await runIn('Pacific/Kiritimati'));
        } finally {
          process.env.TZ = original;
        }
      });
    });

    describe('cancellation detection (#1161)', () => {
      it('should emit a cancelled event for an order in the canceled state (state 6)', async () => {
        const orders: PrestashopOrder[] = [
          {
            id: '7',
            current_state: '6',
            date_add: '2024-03-01 09:00:00',
            date_upd: '2024-03-02 14:00:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

        expect(result.items[0]).toMatchObject({
          externalOrderId: '7',
          eventType: 'cancelled',
          occurredAt: '2024-03-02 14:00:00',
        });
        // eventKey carries the event type so a cancel is dedupe-distinct from a
        // prior created/updated at a different date_upd.
        expect(result.items[0].eventKey).toBe('7:2024-03-02 14:00:00:cancelled');
      });

      it('should take cancellation precedence even when date_add === date_upd', async () => {
        const orders: PrestashopOrder[] = [
          {
            id: '8',
            current_state: '6',
            date_add: '2024-03-03 10:00:00',
            date_upd: '2024-03-03 10:00:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

        expect(result.items[0].eventType).toBe('cancelled');
      });

      it('should keep emitting cancelled for a re-touched order that stays canceled (no flip to updated)', async () => {
        // Regression guard: a still-cancelled order whose date_upd bumped again
        // must NOT read as `updated` (which would re-create it as active).
        const orders: PrestashopOrder[] = [
          {
            id: '9',
            current_state: '6',
            date_add: '2024-03-04 10:00:00',
            date_upd: '2024-03-05 11:30:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({
          fromCursor: '2024-03-05 00:00:00',
          limit: 10,
        });

        expect(result.items[0].eventType).toBe('cancelled');
      });

      it('should not treat a non-canceled updated order as cancelled', async () => {
        const orders: PrestashopOrder[] = [
          {
            id: '10',
            current_state: '2',
            date_add: '2024-03-06 09:00:00',
            date_upd: '2024-03-07 09:00:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

        expect(result.items[0].eventType).toBe('updated');
      });

      it('should classify an order with no current_state as created/updated (undefined guard)', async () => {
        const orders: PrestashopOrder[] = [
          {
            id: '13',
            date_add: '2024-03-12 09:00:00',
            date_upd: '2024-03-13 09:00:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

        expect(result.items[0].eventType).toBe('updated');
      });

      it('should retain a cancelled order when eventTypes filters for ["cancelled"]', async () => {
        const orders: PrestashopOrder[] = [
          {
            id: '11',
            current_state: '6',
            date_add: '2024-03-08 09:00:00',
            date_upd: '2024-03-09 09:00:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({
          fromCursor: null,
          limit: 10,
          eventTypes: ['cancelled'],
        });

        expect(result.items).toHaveLength(1);
        expect(result.items[0].externalOrderId).toBe('11');
      });

      it('should filter out a cancelled order when eventTypes is ["created","updated"]', async () => {
        const orders: PrestashopOrder[] = [
          {
            id: '12',
            current_state: '6',
            date_add: '2024-03-10 09:00:00',
            date_upd: '2024-03-11 09:00:00',
          },
        ];
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orders);

        const result = await adapter.listOrderFeed({
          fromCursor: null,
          limit: 10,
          eventTypes: ['created', 'updated'],
        });

        expect(result.items).toHaveLength(0);
        // Cursor still advances past the filtered-out cancelled order.
        expect(result.nextCursor).toBe('2024-03-11 09:00:00|12');
      });
    });
  });

  describe('merchandise returns (#4624)', () => {
    const moduleReturn = {
      id: 12,
      idOrder: 7,
      state: 1,
      question: '',
      dateAdd: '2026-12-21 10:00:00',
      dateUpd: '2026-12-21 10:00:00',
      lines: [],
    };

    function withModule(readReturns: jest.Mock): PrestashopOrderSourceAdapter {
      return new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        undefined,
        { readReturns } as never
      );
    }

    it('should page returns after the cursor id and advance it to the last one read', async () => {
      const readReturns = jest.fn().mockResolvedValue([moduleReturn, { ...moduleReturn, id: 13 }]);

      const page = await withModule(readReturns).listReturnFeed({ fromCursor: '11', limit: 50 });

      expect(readReturns).toHaveBeenCalledWith({ sinceId: 11, limit: 50 });
      expect(page.items.map((i) => [i.externalReturnId, i.externalOrderId])).toEqual([
        ['12', '7'],
        ['13', '7'],
      ]);
      expect(page.nextCursor).toBe('13');
    });

    it('should keep the cursor on an empty page and answer a missing return as a 404', async () => {
      const readReturns = jest.fn().mockResolvedValue([]);
      const reader = withModule(readReturns);

      await expect(reader.listReturnFeed({ fromCursor: '13', limit: 50 })).resolves.toEqual({
        items: [],
        nextCursor: '13',
      });
      await expect(reader.getReturn({ externalReturnId: '99' })).rejects.toMatchObject({ statusCode: 404 });
    });

    it('should read no returns when the host cannot sign module requests', async () => {
      await expect(adapter.listReturnFeed({ fromCursor: null, limit: 50 })).resolves.toEqual({
        items: [],
        nextCursor: null,
      });
    });
  });

  describe('headCursor (#4228)', () => {
    it('should return the newest order itself as the cursor, with no lookback', async () => {
      mockHttpClient.listResources = jest
        .fn()
        .mockResolvedValueOnce([
          { id: '42', date_add: '2024-06-01 08:00:00', date_upd: '2024-06-01 08:10:00' },
        ]);

      const head = await adapter.headCursor();

      expect(head).toBe('2024-06-01 08:10:00|42');
      expect(mockHttpClient.listResources).toHaveBeenCalledWith(
        'orders',
        { sort: ['date_upd_DESC', 'id_DESC'] },
        1,
        0
      );
    });

    it('should return null when the shop has no orders', async () => {
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      await expect(adapter.headCursor()).resolves.toBeNull();
    });

    it('should fall back to id ordering when the shop refuses date_upd sorting', async () => {
      mockHttpClient.listResources = jest
        .fn()
        .mockRejectedValueOnce(
          new PrestashopApiException(
            'PrestaShop API server error (500): /api/orders',
            500,
            JSON.stringify({ errors: [{ code: 38, message: 'Unable to filter by this field.' }] })
          )
        )
        .mockResolvedValueOnce([
          { id: '7', date_add: '2024-06-01 08:00:00', date_upd: '2024-06-01 08:00:00' },
        ]);

      const head = await adapter.headCursor();

      expect(head).toBe('2024-06-01 08:00:00|7');
      expect(mockHttpClient.listResources).toHaveBeenLastCalledWith(
        'orders',
        { sort: ['id_DESC'] },
        1,
        0
      );
    });

    it('should throw when the newest row is unreadable', async () => {
      mockHttpClient.listResources = jest
        .fn()
        .mockResolvedValueOnce([{ id: '9', date_add: 'x', date_upd: 'garbage' }]);

      await expect(adapter.headCursor()).rejects.toThrow('unreadable');
    });

    it('should propagate a read failure', async () => {
      mockHttpClient.listResources = jest.fn().mockRejectedValueOnce(new Error('boom'));

      await expect(adapter.headCursor()).rejects.toThrow('boom');
    });
  });

  describe('cursorForDate (#4228)', () => {
    it('should return a cursor at the start of the date after probing the date filter', async () => {
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const cursor = await adapter.cursorForDate('2026-10-01');

      expect(cursor).toBe('2026-10-01 00:00:00|0');
      expect(mockHttpClient.listResources).toHaveBeenCalledWith(
        'orders',
        expect.objectContaining({ updatedAfter: '2026-10-01 00:00:00' }),
        1,
        0
      );
    });

    it('should use the date part of a full instant', async () => {
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      await expect(adapter.cursorForDate('2026-10-01T22:30:00Z')).resolves.toBe(
        '2026-10-01 00:00:00|0'
      );
    });

    it('should refuse, never falling back to the whole history, when the shop will not filter by date_upd', async () => {
      mockHttpClient.listResources = jest
        .fn()
        .mockRejectedValueOnce(
          new PrestashopApiException(
            'PrestaShop API server error (500): /api/orders',
            500,
            JSON.stringify({ errors: [{ code: 38, message: 'Unable to filter by this field.' }] })
          )
        );

      const refusal = adapter.cursorForDate('2026-10-01');
      await expect(refusal).rejects.toThrow(/cannot start from a date/);
      await expect(refusal).rejects.toBeInstanceOf(OrderSyncStartUnavailableError);

      // The refusal is remembered, so the next attempt fails without a request.
      mockHttpClient.listResources = jest.fn();
      await expect(adapter.cursorForDate('2026-10-01')).rejects.toThrow(/cannot start from a date/);
      expect(mockHttpClient.listResources).not.toHaveBeenCalled();
    });

    it('should propagate a read failure', async () => {
      mockHttpClient.listResources = jest.fn().mockRejectedValueOnce(new Error('boom'));

      await expect(adapter.cursorForDate('2026-10-01')).rejects.toThrow('boom');
    });

    it('should refuse an unreadable date', async () => {
      await expect(adapter.cursorForDate('soon')).rejects.toBeInstanceOf(
        OrderSyncStartUnavailableError
      );
      await expect(adapter.cursorForDate('soon')).rejects.toThrow('expected an ISO date');
    });
  });

  describe('listOrderFeed - date_upd sort/filter fallback (#2877)', () => {
    /**
     * PrestaShop's own refusal, verified live on 9.0.2: `date_upd` is not on
     * this shop's allowed sort/filter field list for `orders`.
     */
    const codeThirtyEightError = (): PrestashopApiException =>
      new PrestashopApiException(
        'PrestaShop API server error (500): /api/orders',
        500,
        JSON.stringify({
          errors: [
            {
              code: 38,
              message:
                'Unable to filter by this field. However, these are available: id, id_address_delivery, ...',
            },
          ],
        })
      );

    it('should fall back to an id-ordered read within the same poll on a code-38 refusal', async () => {
      const orders: PrestashopOrder[] = [
        { id: '5', date_add: '2024-06-01 08:00:00', date_upd: '2024-06-01 08:00:00' },
      ];
      mockHttpClient.listResources = jest
        .fn()
        .mockRejectedValueOnce(codeThirtyEightError())
        .mockResolvedValueOnce(orders);

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].externalOrderId).toBe('5');
      // Wire format is unchanged (#2605) - still `date_upd|id`, never a
      // second cursor shape.
      expect(result.nextCursor).toBe('2024-06-01 08:00:00|5');

      const calls = listCallsExcludingStates(mockHttpClient);
      expect(calls).toHaveLength(2);
      // Second (fallback) attempt sorts purely by id, no date_upd anywhere.
      expect(calls[1]).toEqual(['orders', { sort: ['id_ASC'] }, 10, 0]);
    });

    it('should skip straight to the id-ordered read once the connection is known unsupported', async () => {
      const sharedCache = new PrestashopOrderFeedCapabilityCache();
      sharedCache.markDateUpdSortUnsupported(connection.id);
      const fallbackAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        sharedCache
      );
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      await fallbackAdapter.listOrderFeed({ fromCursor: '2024-06-01 08:00:00|5', limit: 10 });

      const calls = listCallsExcludingStates(mockHttpClient);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toEqual(['orders', { idAfter: 5, sort: ['id_ASC'] }, 10, 0]);
    });

    it('should remember the refusal across adapter instances sharing the same cache', async () => {
      const sharedCache = new PrestashopOrderFeedCapabilityCache();
      const firstAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        sharedCache
      );
      mockHttpClient.listResources = jest
        .fn()
        .mockRejectedValueOnce(codeThirtyEightError())
        .mockResolvedValueOnce([]);
      await firstAdapter.listOrderFeed({ fromCursor: null, limit: 10 });

      const secondAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        sharedCache
      );
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);
      await secondAdapter.listOrderFeed({ fromCursor: null, limit: 10 });

      // One request only - the second adapter never re-attempts the
      // date_upd sort, because the shared (factory-held) cache already knows.
      expect(listCallsExcludingStates(mockHttpClient)).toHaveLength(1);
    });

    it('should not fall back and should propagate an unrelated PrestashopApiException unchanged', async () => {
      const unrelatedError = new PrestashopApiException(
        'PrestaShop API server error (500): /api/orders',
        500,
        JSON.stringify({ errors: [{ code: 5, message: 'Unable to load object' }] })
      );
      mockHttpClient.listResources = jest.fn().mockRejectedValueOnce(unrelatedError);

      await expect(adapter.listOrderFeed({ fromCursor: null, limit: 10 })).rejects.toBe(
        unrelatedError
      );
      expect(listCallsExcludingStates(mockHttpClient)).toHaveLength(1);
    });

    it('should propagate a non-JSON-body error unchanged rather than guessing it is the known refusal', async () => {
      const opaqueError = new PrestashopApiException(
        'PrestaShop API server error (500): /api/orders',
        500,
        'not json'
      );
      mockHttpClient.listResources = jest.fn().mockRejectedValueOnce(opaqueError);

      await expect(adapter.listOrderFeed({ fromCursor: null, limit: 10 })).rejects.toBe(
        opaqueError
      );
    });

    it('should read from the beginning (no id filter) when falling back with no prior cursor', async () => {
      mockHttpClient.listResources = jest
        .fn()
        .mockRejectedValueOnce(codeThirtyEightError())
        .mockResolvedValueOnce([]);

      await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      const calls = listCallsExcludingStates(mockHttpClient);
      expect(calls[1]).toEqual(['orders', { sort: ['id_ASC'] }, 10, 0]);
    });

    it('should not re-observe an update to an already-read order id in fallback mode (documented guarantee narrowing)', async () => {
      // The order the shop later updates (id 1) never reappears once the
      // connection has fallen back, because the id filter never revisits an
      // id behind the cursor - this is the narrowed #2605 guarantee.
      const sharedCache = new PrestashopOrderFeedCapabilityCache();
      sharedCache.markDateUpdSortUnsupported(connection.id);
      const fallbackAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        sharedCache
      );
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([
        // The shop reports order 1's row again (its date_upd bumped), but the
        // id filter `id > 1` excludes it from the response entirely.
        { id: '2', date_add: '2024-06-02 09:00:00', date_upd: '2024-06-02 09:00:00' },
      ]);

      const result = await fallbackAdapter.listOrderFeed({
        fromCursor: '2024-06-01 08:00:00|1',
        limit: 10,
      });

      expect(result.items.map((i) => i.externalOrderId)).toEqual(['2']);
    });

    it('should advance the cursor past a row with an unusable date_upd, in id-only mode (#2877 review)', async () => {
      // Order 6 carries no usable date_upd (dropped by `toFeedItem`); order 7
      // is fine. Without advancing `lastOrderId` off the raw row id even for
      // the dropped row, the fallback would still make progress here only
      // because order 7 succeeds - so this test isolates the poison row by
      // also covering the case where it is the ONLY thing this page holds.
      const sharedCache = new PrestashopOrderFeedCapabilityCache();
      sharedCache.markDateUpdSortUnsupported(connection.id);
      const fallbackAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        sharedCache
      );
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([
        { id: '6', date_add: '2024-06-02 09:00:00' }, // no date_upd - unusable
      ]);

      const result = await fallbackAdapter.listOrderFeed({
        fromCursor: '2024-06-01 08:00:00|5',
        limit: 10,
      });

      // Nothing usable was emitted, but the read position still moved past
      // id 6 - a re-poll must ask for `id > 6`, not `id > 5` again.
      expect(result.items).toHaveLength(0);
      expect(result.nextCursor).toBe('2024-06-01 08:00:00|6');
    });

    it('should not re-read the identical page forever when every row on it is malformed', async () => {
      const sharedCache = new PrestashopOrderFeedCapabilityCache();
      sharedCache.markDateUpdSortUnsupported(connection.id);
      const fallbackAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        connection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver,
        sharedCache
      );
      mockHttpClient.listResources = jest
        .fn()
        .mockResolvedValueOnce([{ id: '6' }, { id: '7' }])
        .mockResolvedValueOnce([]);

      const first = await fallbackAdapter.listOrderFeed({
        fromCursor: '2024-06-01 08:00:00|5',
        limit: 10,
      });
      expect(first.nextCursor).toBe('2024-06-01 08:00:00|7');

      const second = await fallbackAdapter.listOrderFeed({
        fromCursor: first.nextCursor,
        limit: 10,
      });

      const calls = listCallsExcludingStates(mockHttpClient);
      // The second poll asks for `id > 7`, never `id > 5` again.
      expect(calls[1]).toEqual(['orders', { idAfter: 7, sort: ['id_ASC'] }, 10, 0]);
      expect(second.items).toHaveLength(0);
    });
  });

  describe('getOrder', () => {
    it('should hydrate a full IncomingOrder by external order id', async () => {
      const prestashopOrder: PrestashopOrder = {
        id: '42',
        reference: 'ORDER-042',
        id_customer: '7',
        current_state: '2',
        total_paid: '99.99',
        total_paid_tax_incl: '99.99',
        total_paid_tax_excl: '99.99',
        total_shipping: '0',
        date_add: '2024-01-01 10:00:00',
        date_upd: '2024-01-01 12:00:00',
      };
      const orderRows: PrestashopOrderRow[] = [
        {
          id: '100',
          product_id: '5',
          product_attribute_id: '0',
          product_quantity: '1',
          product_price: '99.99',
          product_reference: 'SKU-5',
        },
      ];

      mockHttpClient.getResource = jest.fn().mockResolvedValueOnce(prestashopOrder);
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(orderRows);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.externalOrderId).toBe('42');
      expect(incoming.customerExternalId).toBe('7');
      expect(incoming.createdAt).toBe('2024-01-01 10:00:00');
      expect(incoming.updatedAt).toBe('2024-01-01 12:00:00');
      // Buyer-placed time (#926) is PrestaShop `date_add`.
      expect(incoming.placedAt).toBe('2024-01-01 10:00:00');
      expect(incoming.items).toHaveLength(1);
      expect(incoming.items[0].productRef).toEqual({ type: 'product', externalId: '5' });
    });

    describe('gift cart rules (#3937)', () => {
      const giftOrder = (discount: string): PrestashopOrder => ({
        id: '7',
        reference: 'GIFTPROBE1',
        id_customer: '3',
        current_state: '2',
        total_paid_tax_incl: '62.5',
        total_paid_tax_excl: '62.5',
        total_shipping: '12.5',
        total_shipping_tax_incl: '12.5',
        total_discounts_tax_incl: discount,
        date_add: '2026-11-05 00:43:34',
        date_upd: '2026-11-05 00:43:34',
      });
      const mergedRow: PrestashopOrderRow = {
        id: '9',
        product_id: '20',
        product_attribute_id: '0',
        product_quantity: '2',
        product_price: '50.000000',
        unit_price_tax_incl: '50.000000',
        product_reference: 'GIFT-SKU-1',
      };

      function mockShop(discount: string, appliedRules: Array<{ id_cart_rule: string; value?: string }>): jest.Mock {
        const getResource = jest.fn().mockImplementation((resource: string) => {
          if (resource === 'orders') return Promise.resolve(giftOrder(discount));
          if (resource === 'cart_rules') {
            return Promise.resolve({ id: 1, gift_product: 20, gift_product_attribute: 0 });
          }
          return Promise.resolve({});
        });
        mockHttpClient.getResource = getResource;
        mockHttpClient.listResources = jest.fn().mockImplementation((resource: string) => {
          if (resource === 'order_details') return Promise.resolve([mergedRow]);
          if (resource === 'order_cart_rules') return Promise.resolve(appliedRules);
          return Promise.resolve([]);
        });
        return getResource;
      }

      it('should split the gift unit into its own 0.00 line and keep the order total', async () => {
        mockShop('50.000000', [{ id_cart_rule: '1', value: '50.000000' }]);

        const incoming = await adapter.getOrder({ externalOrderId: '7' });

        expect(incoming.items.map((i) => [i.id, i.quantity, i.price, i.gift])).toEqual([
          ['9', 1, 50, undefined],
          ['9~gift:1', 1, 0, { source: 'cart-rule', ruleRef: '1' }],
        ]);
        // The gift line keeps the product reference of the row it was split from.
        expect(incoming.items[1].productRef).toEqual({ type: 'product', externalId: '20' });
        expect((incoming.totals as { discountTotal?: number }).discountTotal).toBe(0);
        expect(incoming.totals.total).toBe(62.5);
      });

      it('should report the same line ids on a repeated poll', async () => {
        mockShop('50.000000', [{ id_cart_rule: '1', value: '50.000000' }]);

        const first = await adapter.getOrder({ externalOrderId: '7' });
        const second = await adapter.getOrder({ externalOrderId: '7' });

        expect(second.items.map((i) => [i.id, i.quantity])).toEqual(
          first.items.map((i) => [i.id, i.quantity])
        );
      });

      it('should report no amendment when a stored split snapshot is polled again', async () => {
        mockShop('50.000000', [{ id_cart_rule: '1', value: '50.000000' }]);

        const stored = await adapter.getOrder({ externalOrderId: '7' });
        const repolled = await adapter.getOrder({ externalOrderId: '7' });

        expect(
          diffOrderAmendment(
            { items: stored.items, shippingAddress: stored.shippingAddress },
            repolled,
            { storePii: true }
          )
        ).toEqual([]);
      });

      it('should keep the split of a rule that can be read when another applied rule was deleted', async () => {
        const getResource = mockShop('60.000000', [
          { id_cart_rule: '1', value: '50.000000' },
          { id_cart_rule: '2', value: '10.000000' },
        ]);
        getResource.mockImplementation((resource: string, id?: string) => {
          if (resource === 'orders') return Promise.resolve(giftOrder('60.000000'));
          if (resource === 'cart_rules') {
            return id === '2'
              ? Promise.reject(new Error('404 gone'))
              : Promise.resolve({ id: 1, gift_product: 20, gift_product_attribute: 0 });
          }
          return Promise.resolve({});
        });

        const incoming = await adapter.getOrder({ externalOrderId: '7' });

        expect(incoming.items.map((i) => [i.id, i.quantity])).toEqual([
          ['9', 1],
          ['9~gift:1', 1],
        ]);
        expect((incoming.totals as { discountTotal?: number }).discountTotal).toBe(10);
        expect(incoming.totals.total).toBe(62.5);
      });

      it('should leave a gift merged when the rule credited less than the unit', async () => {
        mockShop('12.500000', [{ id_cart_rule: '1', value: '12.500000' }]);

        const incoming = await adapter.getOrder({ externalOrderId: '7' });

        expect(incoming.items).toHaveLength(1);
        expect(incoming.items[0].quantity).toBe(2);
        expect(incoming.totals.total).toBe(62.5);
      });

      it('should not read cart rules for an order without a discount', async () => {
        mockShop('0.000000', []);

        const incoming = await adapter.getOrder({ externalOrderId: '7' });

        const read = (mockHttpClient.listResources as unknown as jest.Mock<unknown, unknown[]>).mock.calls.map((c) => c[0]);
        expect(read).not.toContain('order_cart_rules');
        expect(incoming.items).toHaveLength(1);
      });

      it('should leave the gift merged when the key cannot read cart rules', async () => {
        mockShop('50.000000', []);
        mockHttpClient.listResources = jest.fn().mockImplementation((resource: string) => {
          if (resource === 'order_details') return Promise.resolve([mergedRow]);
          if (resource === 'order_cart_rules') return Promise.reject(new Error('not allowed'));
          return Promise.resolve([]);
        });

        const incoming = await adapter.getOrder({ externalOrderId: '7' });

        expect(incoming.items).toHaveLength(1);
        expect(incoming.items[0].quantity).toBe(2);
        expect((incoming.totals as { discountTotal?: number }).discountTotal).toBe(50);
      });
    });

    // [module, state id, expected method, expected status, expect a COD amount]
    it.each([
      // The stock "Awaiting Cash on delivery validation" state is silent about
      // money; a core COD module fills that silence so the label has an amount.
      ['ps_cashondelivery', '13', 'cash_on_delivery', 'cod', true],
      // A state that already says paid stays paid: the courier has collected.
      ['ps_cashondelivery', '2', 'cash_on_delivery', 'paid', false],
      // A dead order makes no payment claim.
      ['ps_cashondelivery', '6', 'cash_on_delivery', undefined, false],
      ['ps_wirepayment', '10', 'bank_transfer', undefined, false],
      ['ps_wirepayment', '2', 'bank_transfer', 'paid', false],
      ['payu', '13', 'unknown', undefined, false],
      [undefined, '13', 'unknown', undefined, false],
    ])(
      'should report module %s in state %s as method %s, status %s (#3294)',
      async (module, state, expectedMethod, expectedStatus, expectsCod) => {
        const prestashopOrder: PrestashopOrder = {
          id: '42',
          reference: 'ORDER-042',
          id_customer: '7',
          current_state: state,
          total_paid: '99.99',
          total_paid_tax_incl: '99.99',
          total_paid_tax_excl: '99.99',
          total_shipping: '0',
          date_add: '2024-01-01 10:00:00',
          date_upd: '2024-01-01 12:00:00',
          ...(module === undefined ? {} : { module }),
        };

        mockHttpClient.getResource = jest.fn().mockResolvedValueOnce(prestashopOrder);
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

        const incoming = await adapter.getOrder({ externalOrderId: '42' });

        expect(incoming.paymentMethod).toBe(expectedMethod);
        expect(incoming.paymentStatus).toBe(expectedStatus);
        if (expectsCod) {
          expect(incoming.codToCollect).toEqual({
            amount: incoming.totals.total.toFixed(2),
            currency: incoming.totals.currency,
          });
          expect(incoming.totals.total).toBeGreaterThan(0);
        } else {
          expect(incoming).not.toHaveProperty('codToCollect');
        }
        expect(checkPaymentFactsConsistency(incoming)).toEqual([]);
      },
    );

    describe('operator payment-method map (#3774)', () => {
      const order = (module: string | undefined, state = '13'): PrestashopOrder => ({
        id: '42',
        reference: 'ORDER-042',
        id_customer: '7',
        current_state: state,
        total_paid: '99.99',
        total_paid_tax_incl: '99.99',
        total_paid_tax_excl: '99.99',
        total_shipping: '0',
        date_add: '2024-01-01 10:00:00',
        date_upd: '2024-01-01 12:00:00',
        ...(module === undefined ? {} : { module }),
      });

      const adapterWithMap = (
        map: Record<string, string> | undefined
      ): PrestashopOrderSourceAdapter =>
        new PrestashopOrderSourceAdapter(
          mockHttpClient,
          orderMapper,
          {
            ...connection,
            config: {
              ...connection.config,
              ...(map === undefined ? {} : { paymentMethodMap: map }),
            },
          },
          currencyResolver as unknown as PrestashopOrderCurrencyResolver
        );

      const read = async (
        target: PrestashopOrderSourceAdapter,
        prestashopOrder: PrestashopOrder
      ): ReturnType<PrestashopOrderSourceAdapter['getOrder']> => {
        mockHttpClient.getResource = jest.fn().mockResolvedValueOnce(prestashopOrder);
        mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);
        return target.getOrder({ externalOrderId: '42' });
      };

      it('should report the payment module verbatim as the source payment method', async () => {
        const incoming = await read(adapterWithMap(undefined), order('PayU'));

        expect(incoming.sourcePaymentMethod).toBe('PayU');
        expect(incoming.paymentMethod).toBe('unknown');
      });

      it('should omit the source payment method when the order carries no module', async () => {
        const incoming = await read(adapterWithMap({ payu: 'online' }), order(undefined));

        expect(incoming).not.toHaveProperty('sourcePaymentMethod');
        expect(incoming.paymentMethod).toBe('unknown');
      });

      it('should fill an unknown module from the operator map, case-insensitively', async () => {
        const incoming = await read(adapterWithMap({ payu: 'online' }), order('PayU', '2'));

        expect(incoming.paymentMethod).toBe('online');
        expect(incoming.paymentStatus).toBe('paid');
        expect(incoming).not.toHaveProperty('codToCollect');
        expect(checkPaymentFactsConsistency(incoming)).toEqual([]);
      });

      it('should give a module mapped to cash on delivery the COD status and the gross total', async () => {
        const incoming = await read(
          adapterWithMap({ pobranie_plus: 'cash_on_delivery' }),
          order('pobranie_plus')
        );

        expect(incoming.paymentMethod).toBe('cash_on_delivery');
        expect(incoming.paymentStatus).toBe('cod');
        expect(incoming.codToCollect).toEqual({
          amount: incoming.totals.total.toFixed(2),
          currency: incoming.totals.currency,
        });
        expect(checkPaymentFactsConsistency(incoming)).toEqual([]);
      });

      it('should never override a module PrestaShop itself defines', async () => {
        const incoming = await read(
          adapterWithMap({ ps_cashondelivery: 'online' }),
          order('ps_cashondelivery')
        );

        expect(incoming.paymentMethod).toBe('cash_on_delivery');
      });

      it('should leave an unmapped module unknown', async () => {
        const incoming = await read(adapterWithMap({ payu: 'online' }), order('stripe'));

        expect(incoming.paymentMethod).toBe('unknown');
      });

      it('should classify only the modules PrestaShop defines for the discovery read', () => {
        expect(adapter.classifyPlatformPaymentMethod('ps_cashondelivery')).toBe('cash_on_delivery');
        expect(adapter.classifyPlatformPaymentMethod('PS_WirePayment')).toBe('bank_transfer');
        expect(adapter.classifyPlatformPaymentMethod('payu')).toBe('unknown');
      });
    });

    describe('currency (#2277)', () => {
      const orderWithCurrency: PrestashopOrder = {
        id: '42',
        reference: 'ORDER-042',
        id_currency: '2',
        total_paid_tax_incl: '249.00',
        total_paid_tax_excl: '202.44',
        total_shipping: '0',
        date_add: '2024-01-01 10:00:00',
        date_upd: '2024-01-01 12:00:00',
      };

      beforeEach(() => {
        mockHttpClient.getResource = jest.fn().mockResolvedValue(orderWithCurrency);
        mockHttpClient.listResources = jest.fn().mockResolvedValue([]);
      });

      it('should denominate the order in the resolved currency rather than a hardcoded EUR', async () => {
        currencyResolver.resolveOrderCurrencyIso.mockResolvedValueOnce('PLN');

        const incoming = await adapter.getOrder({ externalOrderId: '42' });

        expect(incoming.totals.currency).toBe('PLN');
        expect(incoming.totals.total).toBe(249.0);
      });

      it("should hand the resolver the order's own id_currency and reference", async () => {
        await adapter.getOrder({ externalOrderId: '42' });

        expect(currencyResolver.resolveOrderCurrencyIso).toHaveBeenCalledWith(
          expect.objectContaining({
            connectionId: connection.id,
            idCurrency: '2',
            orderRef: 'ORDER-042',
          })
        );
      });

      it('should fall back to the external order id when the order carries no reference', async () => {
        mockHttpClient.getResource = jest
          .fn()
          .mockResolvedValue({ ...orderWithCurrency, reference: undefined });

        await adapter.getOrder({ externalOrderId: '42' });

        expect(currencyResolver.resolveOrderCurrencyIso).toHaveBeenCalledWith(
          expect.objectContaining({ orderRef: '42' })
        );
      });

      it('should propagate a refusal instead of ingesting the order under a substituted currency', async () => {
        currencyResolver.resolveOrderCurrencyIso.mockRejectedValueOnce(
          new PrestashopCurrencyUnknownException('Currency id 9 unknown in PrestaShop')
        );

        await expect(adapter.getOrder({ externalOrderId: '42' })).rejects.toThrow(
          PrestashopCurrencyUnknownException
        );
      });
    });

    it('should translate a 404 from the webservice client into PrestashopResourceNotFoundException', async () => {
      mockHttpClient.getResource = jest
        .fn()
        .mockRejectedValueOnce(new PrestashopApiException('Not Found', 404));
      await expect(adapter.getOrder({ externalOrderId: '999' })).rejects.toThrow(
        PrestashopResourceNotFoundException
      );
    });

    it('should propagate non-404 webservice errors unchanged (not mask them as not-found)', async () => {
      const serverError = new PrestashopApiException('Upstream 500', 500);
      mockHttpClient.getResource = jest.fn().mockRejectedValueOnce(serverError);
      await expect(adapter.getOrder({ externalOrderId: '999' })).rejects.toBe(serverError);
    });

    it('should propagate transport errors (no status code) unchanged', async () => {
      const networkError = new Error('ECONNREFUSED');
      mockHttpClient.getResource = jest.fn().mockRejectedValueOnce(networkError);
      await expect(adapter.getOrder({ externalOrderId: '999' })).rejects.toBe(networkError);
    });
  });

  describe('getOrder - buyer note (#3538)', () => {
    const prestashopOrder: PrestashopOrder = {
      id: '42',
      reference: 'ORDER-042',
      id_customer: '7',
      current_state: '2',
      total_paid: '99.99',
      total_paid_tax_incl: '99.99',
      total_paid_tax_excl: '99.99',
      total_shipping: '0',
      date_add: '2024-01-01 10:00:00',
      date_upd: '2024-01-01 12:00:00',
    };

    beforeEach(() => {
      serveThreads.enabled = true;
    });
    afterEach(() => {
      serveThreads.enabled = false;
    });

    function script(responses: Array<unknown[] | Error>): jest.Mock {
      const list = jest.fn();
      for (const response of responses) {
        if (response instanceof Error) {
          list.mockRejectedValueOnce(response);
        } else {
          list.mockResolvedValueOnce(response);
        }
      }
      mockHttpClient.getResource = jest.fn().mockResolvedValueOnce(prestashopOrder);
      mockHttpClient.listResources = list as unknown as typeof mockHttpClient.listResources;
      return list;
    }

    it('should return only the earliest buyer message, ignoring staff replies and later buyer messages', async () => {
      // order_details, customer_threads, customer_messages
      script([
        [],
        [{ id: '5', id_order: '42' }],
        [
          { id: '12', id_customer_thread: '5', id_employee: '0', message: 'Second', date_add: '2024-01-02 09:00:00' },
          { id: '10', id_customer_thread: '5', id_employee: '0', message: 'First', date_add: '2024-01-01 10:00:00' },
          { id: '9', id_customer_thread: '5', id_employee: '3', message: 'Staff first', date_add: '2024-01-01 09:00:00' },
          { id: '11', id_customer_thread: '5', id_employee: '3', message: 'Staff reply', date_add: '2024-01-01 11:00:00' },
        ],
      ]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBe('First');
    });

    it('should not treat a later contact message as the checkout note (B-6)', async () => {
      script([
        [],
        [{ id: '5', id_order: '42' }],
        [
          { id: '12', id_customer_thread: '5', id_employee: '0', message: 'Where is my parcel?', date_add: '2024-01-03 09:00:00' },
        ],
      ]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBeNull();
    });

    it('should accept a checkout message written within the window after the order (B-6)', async () => {
      script([
        [],
        [{ id: '5', id_order: '42' }],
        [
          { id: '12', id_customer_thread: '5', id_employee: '0', message: 'Ring twice', date_add: '2024-01-01 10:04:00' },
        ],
      ]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBe('Ring twice');
    });

    it('should decode HTML entities and line breaks in the note (N-26)', async () => {
      script([
        [],
        [{ id: '5', id_order: '42' }],
        [
          { id: '12', id_customer_thread: '5', id_employee: '0', message: 'Tom &amp; Jerry<br />door 5', date_add: '2024-01-01 10:00:00' },
        ],
      ]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBe('Tom & Jerry\ndoor 5');
    });

    it('should ask the shop for the order thread and only buyer messages', async () => {
      const list = script([[], [{ id: '5' }, { id: '6' }], []]);

      await adapter.getOrder({ externalOrderId: '42' });

      const calls = list.mock.calls as unknown[][];
      const threadCall = calls.find((call) => call[0] === 'customer_threads');
      const messageCall = calls.find((call) => call[0] === 'customer_messages');
      expect(threadCall?.[1]).toMatchObject({ custom: { id_order: '42' } });
      expect(messageCall?.[1]).toMatchObject({
        custom: { id_customer_thread: ['5', '6'], id_employee: 0 },
      });
    });

    it('should report asserted none when the order has no thread', async () => {
      script([[], []]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBeNull();
    });

    it('should report asserted none when the thread holds no buyer message', async () => {
      script([[], [{ id: '5' }], []]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBeNull();
    });

    it.each([
      ['an authentication refusal', new PrestashopAuthenticationException('no permission')],
      ['a 403', new PrestashopApiException('forbidden', 403, '')],
      ['a missing resource', new PrestashopResourceNotFoundException('no resource')],
    ])('should leave the note unknown when the thread resource answers %s', async (_label, error) => {
      script([[], error]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBeUndefined();
      expect('buyerNote' in incoming).toBe(false);
    });

    it('should import the order with the note unknown when the thread resource answers a server error (N-24)', async () => {
      const serverError = new PrestashopApiException('boom', 500, '');
      script([[], serverError]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.buyerNote).toBeUndefined();
      expect('buyerNote' in incoming).toBe(false);
    });
  });

  describe('getOrder - pickupPoint resolution', () => {
    const baseOrder: PrestashopOrder = {
      id: '42',
      reference: 'ORDER-042',
      id_customer: '7',
      id_address_delivery: '5',
      current_state: '2',
      total_paid: '99.99',
      date_add: '2024-01-01 10:00:00',
      date_upd: '2024-01-01 12:00:00',
    };
    const baseOrderRows: PrestashopOrderRow[] = [];

    // Resource-keyed getResource mock. Since #<issue> the adapter also hydrates
    // the buyer address (and its country) inside getOrder, so the call sequence
    // is no longer "order then address" - these tests dispatch by (resource,id)
    // instead of relying on call order.
    const keyedGetResource = (address: Record<string, unknown> | Error): void => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(baseOrder);
        if (resource === 'addresses') {
          return address instanceof Error
            ? Promise.reject(address)
            : Promise.resolve({ id, ...address });
        }
        // Country value is irrelevant to pickup-point resolution; any ISO is fine here.
        if (resource === 'countries') return Promise.resolve({ id, iso_code: 'PL' });
        return Promise.resolve({});
      });
    };

    it('should populate pickupPoint when inpostPsModuleType is official_inpost and address2 is a paczkomat code', async () => {
      const inpostConnection = createTestConnection({
        config: { inpostPsModuleType: 'official_inpost' },
      });
      const inpostAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        inpostConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      keyedGetResource({ address2: 'POZ08A' });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await inpostAdapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toEqual({ id: 'POZ08A' });
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('addresses', '5');
    });

    it('should leave pickupPoint undefined when inpostPsModuleType is none', async () => {
      const noneConnection = createTestConnection({
        config: { inpostPsModuleType: 'none' },
      });
      const noneAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        noneConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      keyedGetResource({ address2: 'POZ08A' });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await noneAdapter.getOrder({ externalOrderId: '42' });

      // pickupPoint stays undefined because the module type is not official_inpost,
      // even though the address itself is hydrated for the buyer profile.
      expect(incoming.pickupPoint).toBeUndefined();
    });

    it('should leave pickupPoint undefined when inpostPsModuleType is absent', async () => {
      keyedGetResource({ address2: 'POZ08A' });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toBeUndefined();
    });

    it('should leave pickupPoint undefined when address2 does not match paczkomat format', async () => {
      const inpostConnection = createTestConnection({
        config: { inpostPsModuleType: 'official_inpost' },
      });
      const inpostAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        inpostConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      keyedGetResource({ address2: 'Piętro 2' });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await inpostAdapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toBeUndefined();
    });

    it('should leave pickupPoint undefined when address fetch fails', async () => {
      const inpostConnection = createTestConnection({
        config: { inpostPsModuleType: 'official_inpost' },
      });
      const inpostAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        inpostConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      keyedGetResource(new PrestashopApiException('Not Found', 404));
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await inpostAdapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toBeUndefined();
    });

    it('should normalise paczkomat code to uppercase', async () => {
      const inpostConnection = createTestConnection({
        config: { inpostPsModuleType: 'official_inpost' },
      });
      const inpostAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        inpostConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      keyedGetResource({ address2: 'poz08a' });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await inpostAdapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toEqual({ id: 'POZ08A' });
    });

    it('should populate pickupPoint for a three-digit paczkomat code (WAW124)', async () => {
      const inpostConnection = createTestConnection({
        config: { inpostPsModuleType: 'official_inpost' },
      });
      const inpostAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        inpostConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      keyedGetResource({ address2: 'WAW124' });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await inpostAdapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toEqual({ id: 'WAW124' });
    });

    it('should leave pickupPoint undefined when id_address_delivery is absent', async () => {
      const inpostConnection = createTestConnection({
        config: { inpostPsModuleType: 'official_inpost' },
      });
      const inpostAdapter = new PrestashopOrderSourceAdapter(
        mockHttpClient,
        orderMapper,
        inpostConnection,
        currencyResolver as unknown as PrestashopOrderCurrencyResolver
      );
      const orderWithoutAddress: PrestashopOrder = { ...baseOrder, id_address_delivery: undefined };
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string) => {
        if (resource === 'orders') return Promise.resolve(orderWithoutAddress);
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce(baseOrderRows);

      const incoming = await inpostAdapter.getOrder({ externalOrderId: '42' });

      expect(incoming.pickupPoint).toBeUndefined();
      // No address/country round-trips; the only other read is the buyer
      // e-mail hydration (#1928), which is keyed on id_customer, not address.
      expect(mockHttpClient.getResource).toHaveBeenCalledTimes(2);
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('orders', '42');
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('customers', '7');
    });
  });

  describe('getOrder - order line items (PS9 order_details rename)', () => {
    it('should fetch order rows from the order_details resource (renamed from order_rows in PS9)', async () => {
      const prestashopOrder: PrestashopOrder = {
        id: '42',
        reference: 'ORDER-042',
        id_customer: '7',
        current_state: '2',
        total_paid: '99.99',
        date_add: '2024-01-01 10:00:00',
        date_upd: '2024-01-01 12:00:00',
      };
      mockHttpClient.getResource = jest.fn().mockResolvedValueOnce(prestashopOrder);
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      await adapter.getOrder({ externalOrderId: '42' });

      expect(mockHttpClient.listResources).toHaveBeenCalledWith(
        'order_details',
        { custom: { id_order: '42' }, sort: ['id_ASC'] },
        100,
        0
      );
    });

    it('should ingest every line of an order whose lines span several pages (#2608)', async () => {
      const prestashopOrder: PrestashopOrder = {
        id: '42',
        reference: 'ORDER-042',
        id_customer: '7',
        current_state: '2',
        total_paid: '99.99',
        date_add: '2024-01-01 10:00:00',
        date_upd: '2024-01-01 12:00:00',
      };
      const TOTAL_LINES = 250;
      const allRows: PrestashopOrderRow[] = Array.from({ length: TOTAL_LINES }, (_, i) => ({
        id: String(i + 1),
        product_id: String(i + 1),
        product_quantity: '1',
        product_price: '1.00',
        product_reference: `SKU-${i + 1}`,
      }));
      mockHttpClient.getResource = jest.fn().mockResolvedValue(prestashopOrder);
      mockHttpClient.listResources = jest.fn(
        (_resource: string, _filters: unknown, limit?: number, offset?: number) =>
          Promise.resolve(allRows.slice(offset ?? 0, (offset ?? 0) + (limit ?? 100)))
      ) as unknown as jest.Mocked<IPrestashopWebserviceClient>['listResources'];

      const order = await adapter.getOrder({ externalOrderId: '42' });

      expect(order.items).toHaveLength(TOTAL_LINES);
      expect(listCallsExcludingStates(mockHttpClient)).toHaveLength(3);
    });

    it('should refuse the order rather than mirror it with lines missing when the page budget runs out (#2608)', async () => {
      const prestashopOrder: PrestashopOrder = {
        id: '42',
        reference: 'ORDER-042',
        id_customer: '7',
        current_state: '2',
        total_paid: '99.99',
        date_add: '2024-01-01 10:00:00',
        date_upd: '2024-01-01 12:00:00',
      };
      const fullPage: PrestashopOrderRow[] = Array.from({ length: 100 }, (_, i) => ({
        id: String(i + 1),
        product_id: String(i + 1),
        product_quantity: '1',
        product_price: '1.00',
      }));
      mockHttpClient.getResource = jest.fn().mockResolvedValue(prestashopOrder);
      mockHttpClient.listResources = jest.fn().mockResolvedValue(fullPage);

      await expect(adapter.getOrder({ externalOrderId: '42' })).rejects.toBeInstanceOf(
        PrestashopTruncatedReadException
      );
    });
  });

  describe('getOrder - buyer address hydration', () => {
    const orderWithAddresses: PrestashopOrder = {
      id: '42',
      reference: 'ORDER-042',
      id_customer: '7',
      id_address_invoice: '11',
      id_address_delivery: '11',
      current_state: '2',
      total_paid: '99.99',
      date_add: '2024-01-01 10:00:00',
      date_upd: '2024-01-01 12:00:00',
    };

    it('should hydrate billing/shipping address from the addresses resource and resolve country ISO-2', async () => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(orderWithAddresses);
        if (resource === 'addresses') {
          return Promise.resolve({
            id,
            firstname: 'Jan',
            lastname: 'Kowalski',
            company: 'ACME Sp. z o.o.',
            address1: 'ul. Testowa 1',
            address2: 'm. 4',
            city: 'Poznań',
            postcode: '60-001',
            phone: '+48123456789',
            id_country: '14',
          });
        }
        if (resource === 'countries') return Promise.resolve({ id, iso_code: 'pl' });
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.billingAddress).toEqual({
        firstName: 'Jan',
        lastName: 'Kowalski',
        company: 'ACME Sp. z o.o.',
        address1: 'ul. Testowa 1',
        address2: 'm. 4',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
        phone: '+48123456789',
      });
      // Delivery uses the same address id (11) → shipping equals billing.
      expect(incoming.shippingAddress).toEqual(incoming.billingAddress);
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('addresses', '11');
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('countries', '14');
    });

    it('should leave country empty and still hydrate the address when the country fetch fails', async () => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(orderWithAddresses);
        if (resource === 'addresses') {
          return Promise.resolve({
            id,
            address1: 'ul. Testowa 1',
            city: 'Poznań',
            postcode: '60-001',
            id_country: '14',
          });
        }
        if (resource === 'countries') return Promise.reject(new Error('boom'));
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.billingAddress?.country).toBe('');
      expect(incoming.billingAddress?.address1).toBe('ul. Testowa 1');
    });

    it('should leave addresses undefined when the order carries no address ids', async () => {
      const orderNoAddr: PrestashopOrder = { ...orderWithAddresses };
      delete orderNoAddr.id_address_invoice;
      delete orderNoAddr.id_address_delivery;
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string) => {
        if (resource === 'orders') return Promise.resolve(orderNoAddr);
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.billingAddress).toBeUndefined();
      expect(incoming.shippingAddress).toBeUndefined();
      // No address/country round-trips - the order plus the buyer e-mail read
      // (#1928) are the only calls.
      expect(mockHttpClient.getResource).toHaveBeenCalledTimes(2);
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('orders', '42');
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('customers', '7');
    });

    it('should fall back to billing address for shipping when delivery hydration fails', async () => {
      const order: PrestashopOrder = {
        ...orderWithAddresses,
        id_address_invoice: '11',
        id_address_delivery: '22',
      };
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(order);
        if (resource === 'addresses') {
          if (id === '22') return Promise.reject(new Error('delivery 404'));
          return Promise.resolve({
            id,
            address1: 'Bill St 1',
            city: 'Warsaw',
            postcode: '00-001',
            id_country: '14',
          });
        }
        if (resource === 'countries') return Promise.resolve({ id, iso_code: 'PL' });
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.shippingAddress).toEqual(incoming.billingAddress);
      expect(incoming.billingAddress?.address1).toBe('Bill St 1');
    });

    it('should carry the buyer tax id verbatim from vat_number (#2599)', async () => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(orderWithAddresses);
        if (resource === 'addresses') {
          return Promise.resolve({
            id,
            address1: 'ul. Testowa 1',
            city: 'Poznań',
            postcode: '60-001',
            id_country: '14',
            vat_number: ' PL 123-456-78-90 ',
          });
        }
        if (resource === 'countries') return Promise.resolve({ id, iso_code: 'PL' });
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.billingAddress?.taxId).toBe('PL 123-456-78-90');
      expect(incoming.shippingAddress?.taxId).toBe('PL 123-456-78-90');
    });

    it('should read a blank vat_number as unknown, not as the buyer having no tax id (#2599 review)', async () => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(orderWithAddresses);
        if (resource === 'addresses') {
          return Promise.resolve({
            id,
            address1: 'ul. Testowa 1',
            city: 'Poznań',
            postcode: '60-001',
            id_country: '14',
            vat_number: '',
          });
        }
        if (resource === 'countries') return Promise.resolve({ id, iso_code: 'PL' });
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      // A blank optional field is the shop never recording one. Reading it as
      // asserted-none would let a `buyerHasTaxId === false` routing rule pick
      // the fiscal document for nearly every B2C order.
      expect(incoming.billingAddress?.taxId).toBeUndefined();
    });

    it('should leave the tax id unknown when the address resource carries no vat_number at all (#2599)', async () => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(orderWithAddresses);
        if (resource === 'addresses') {
          return Promise.resolve({
            id,
            address1: 'ul. Testowa 1',
            city: 'Poznań',
            postcode: '60-001',
            id_country: '14',
          });
        }
        if (resource === 'countries') return Promise.resolve({ id, iso_code: 'PL' });
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValueOnce([]);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.billingAddress?.taxId).toBeUndefined();
    });
  });

  describe('getOrder - buyer e-mail hydration (#1928)', () => {
    const baseOrder: PrestashopOrder = {
      id: '42',
      reference: 'ORDER-042',
      id_customer: '7',
      current_state: '2',
      total_paid: '99.99',
      date_add: '2024-01-01 10:00:00',
      date_upd: '2024-01-01 12:00:00',
    };

    /**
     * `customer` as an Error rejects the `customers` read; as a record it
     * resolves. Keyed by resource so the assertion never depends on call order.
     */
    const keyedGetResource = (
      customer: Record<string, unknown> | Error,
      order: PrestashopOrder = baseOrder
    ): void => {
      mockHttpClient.getResource = jest.fn().mockImplementation((resource: string, id: string) => {
        if (resource === 'orders') return Promise.resolve(order);
        if (resource === 'customers') {
          return customer instanceof Error
            ? Promise.reject(customer)
            : Promise.resolve({ id, ...customer });
        }
        return Promise.resolve({});
      });
      mockHttpClient.listResources = jest.fn().mockResolvedValue([]);
    };

    it('should populate customerEmail from the customers resource', async () => {
      keyedGetResource({ email: 'buyer@example.com' });

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.customerEmail).toBe('buyer@example.com');
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('customers', '7');
    });

    it('should leave customerEmail undefined and still return the order when the customers read fails', async () => {
      keyedGetResource(new PrestashopApiException('Forbidden', 403));

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      // Best-effort, mirroring hydrateAddress: a revoked `customers` WS
      // permission must not fail ingestion of an otherwise-valid order.
      expect(incoming.customerEmail).toBeUndefined();
      expect(incoming.externalOrderId).toBe('42');
      expect(incoming.customerExternalId).toBe('7');
    });

    it('should leave customerEmail undefined when the customer record carries no email', async () => {
      keyedGetResource({});

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.customerEmail).toBeUndefined();
    });

    it('should treat a blank email as absent rather than emitting an empty string', async () => {
      keyedGetResource({ email: '   ' });

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.customerEmail).toBeUndefined();
    });

    it('should trim surrounding whitespace off the email', async () => {
      keyedGetResource({ email: '  buyer@example.com  ' });

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.customerEmail).toBe('buyer@example.com');
    });

    it('should skip the customers read entirely when the order carries no id_customer', async () => {
      const orderNoCustomer: PrestashopOrder = { ...baseOrder, id_customer: undefined };
      keyedGetResource({ email: 'buyer@example.com' }, orderNoCustomer);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.customerEmail).toBeUndefined();
      expect(incoming.customerExternalId).toBeUndefined();
      expect(mockHttpClient.getResource).not.toHaveBeenCalledWith('customers', expect.anything());
    });

    it('should accept a numeric id_customer', async () => {
      const numericOrder: PrestashopOrder = { ...baseOrder, id_customer: 7 };
      keyedGetResource({ email: 'buyer@example.com' }, numericOrder);

      const incoming = await adapter.getOrder({ externalOrderId: '42' });

      expect(incoming.customerEmail).toBe('buyer@example.com');
      expect(mockHttpClient.getResource).toHaveBeenCalledWith('customers', '7');
    });
  });
});
