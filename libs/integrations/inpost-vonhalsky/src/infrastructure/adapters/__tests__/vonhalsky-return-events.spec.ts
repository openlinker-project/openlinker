/**
 * InPost Von Halsky return events - unit tests
 *
 * The return feed reads the `RETURN_CREATED` order events since its cursor, and
 * the full list of returns that wait for a decision every 15 minutes. The real
 * client runs. Only the network is replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import type { ReturnFeedOutput } from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import {
  listOf,
  RETURN_ID,
  returnRow,
  routedInpost,
  type RoutedInpost,
} from '../../../__tests__/vonhalsky-return.fixture';
import { answer, ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';

type Json = Record<string, unknown>;

const NOW = '2026-12-31T12:00:00.000Z';
const FIVE_MINUTES_AGO = '2026-12-31T11:55:00.000Z';
const EVENTS = 'GET /v1/orders/events';
const WAITING = 'GET /v2/returns';
const WAITING_CALL = 'GET /v2/returns?status=NEW&limit=30&offset=0';

function returnEvent(id: string, orderId: string | null, occurredAt: string): Json {
  return {
    id,
    order: orderId === null ? {} : { id: orderId },
    orderEventType: 'RETURN_CREATED',
    occurredAt,
  };
}

/** Newest first, as InPost lists them. */
const events = (...rows: Json[]): Response => answer(200, { data: rows });

/** The event `e-0` at 11:50 was taken, and the full list ran 5 minutes ago. */
const SAVED = `2026-12-31T11:50:00.000Z|e-0|${FIVE_MINUTES_AGO}`;
const TAKEN = returnEvent('e-0', 'VH-0999', '2026-12-31T11:50:00.000Z');

async function setup(
  routes: Parameters<typeof routedInpost>[0],
): Promise<RoutedInpost & { adapter: VonHalskyOrderSourceAdapter }> {
  const inpost = await routedInpost(routes);
  const adapter = new VonHalskyOrderSourceAdapter(
    'connection-1',
    ORGANIZATION_ID,
    inpost.client,
    () => new Date(NOW),
  );
  return { ...inpost, adapter };
}

const ids = ({ items }: ReturnFeedOutput): string[] => items.map((item) => item.externalReturnId);

describe('InPost Von Halsky return events', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('first read', () => {
    it('should start after the newest event and read the full list', async () => {
      const { adapter, calls } = await setup({
        [EVENTS]: events(returnEvent('e-9', 'VH-1009', '2026-12-31T11:40:00.000Z')),
        [WAITING]: listOf(returnRow()),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: null, limit: 30 });
      expect(ids(feed)).toEqual([RETURN_ID]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:40:00.000Z|e-9|${NOW}`);
      expect(calls).toEqual(['GET /v1/orders/events?eventType=RETURN_CREATED&limit=1', WAITING_CALL]);
    });

    it('should start from now when no return event exists yet', async () => {
      const { adapter } = await setup({ [EVENTS]: events(), [WAITING]: listOf() });
      await expect(adapter.listReturnFeed({ fromCursor: null, limit: 30 })).resolves.toEqual({
        items: [],
        nextCursor: `${NOW}||${NOW}`,
      });
    });
  });

  describe('events since the cursor', () => {
    it('should read every return of the orders that the new events name, also a decided one', async () => {
      const { adapter, calls } = await setup({
        [EVENTS]: events(
          returnEvent('e-2', 'VH-1002', '2026-12-31T11:58:00.000Z'),
          returnEvent('e-1', 'VH-1001', '2026-12-31T11:56:00.000Z'),
          TAKEN,
        ),
        'GET /v2/orders/VH-1001/returns': listOf(returnRow()),
        'GET /v2/orders/VH-1002/returns': listOf(
          returnRow({ id: 'r-2', orderId: 'VH-1002', status: 'ACCEPTED' }),
        ),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: SAVED, limit: 30 });
      expect(feed.items).toEqual([
        expect.objectContaining({ externalReturnId: RETURN_ID, eventKey: RETURN_ID }),
        expect.objectContaining({ externalReturnId: 'r-2', externalOrderId: 'VH-1002' }),
      ]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:58:00.000Z|e-2|${FIVE_MINUTES_AGO}`);
      expect(calls).toEqual([
        'GET /v1/orders/events?eventType=RETURN_CREATED&limit=100',
        'GET /v2/orders/VH-1001/returns?limit=30&offset=0',
        'GET /v2/orders/VH-1002/returns?limit=30&offset=0',
      ]);
    });

    it('should keep the cursor and send one call when nothing happened', async () => {
      const { adapter, calls } = await setup({ [EVENTS]: events(TAKEN) });
      await expect(adapter.listReturnFeed({ fromCursor: SAVED, limit: 30 })).resolves.toEqual({
        items: [],
        nextCursor: SAVED,
      });
      expect(calls).toHaveLength(1);
    });

    it('should read the full list again 15 minutes after the last one', async () => {
      const cursor = '2026-12-31T11:50:00.000Z|e-0|2026-12-31T11:45:00.000Z';
      const { adapter, calls } = await setup({
        [EVENTS]: events(TAKEN),
        [WAITING]: listOf(returnRow()),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: cursor, limit: 30 });
      expect(ids(feed)).toEqual([RETURN_ID]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:50:00.000Z|e-0|${NOW}`);
      expect(calls).toContain(WAITING_CALL);
    });

    it('should take the orders of the oldest events first, up to the limit', async () => {
      const { adapter, calls } = await setup({
        [EVENTS]: events(
          returnEvent('e-2', 'VH-1002', '2026-12-31T11:58:00.000Z'),
          returnEvent('e-1', 'VH-1001', '2026-12-31T11:56:00.000Z'),
          TAKEN,
        ),
        'GET /v2/orders/VH-1001/returns': listOf(returnRow()),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: SAVED, limit: 1 });
      expect(ids(feed)).toEqual([RETURN_ID]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:56:00.000Z|e-1|${FIVE_MINUTES_AGO}`);
      expect(calls).not.toContain('GET /v2/orders/VH-1002/returns?limit=30&offset=0');
    });

    it('should skip an event without an order', async () => {
      const { adapter } = await setup({
        [EVENTS]: events(returnEvent('e-1', null, '2026-12-31T11:56:00.000Z'), TAKEN),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: SAVED, limit: 30 });
      expect(feed.items).toEqual([]);
      expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('e-1'));
    });
  });

  describe('backstop', () => {
    it('should read the full list when the returns of an order cannot be read', async () => {
      const { adapter, calls } = await setup({
        [EVENTS]: events(returnEvent('e-1', 'VH-1001', '2026-12-31T11:56:00.000Z'), TAKEN),
        'GET /v2/orders/VH-1001/returns': new Error('socket hang up'),
        [WAITING]: listOf(returnRow()),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: SAVED, limit: 30 });
      expect(ids(feed)).toEqual([RETURN_ID]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:56:00.000Z|e-1|${NOW}`);
      expect(calls).toContain(WAITING_CALL);
      expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('VH-1001'));
    });

    it('should read the full list and keep the position when the events cannot be read', async () => {
      const { adapter } = await setup({
        [EVENTS]: new Error('socket hang up'),
        [WAITING]: listOf(returnRow()),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: SAVED, limit: 30 });
      expect(ids(feed)).toEqual([RETURN_ID]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:50:00.000Z|e-0|${NOW}`);
    });

    it('should fail the poll when the full list cannot be read either', async () => {
      const { adapter } = await setup({
        [EVENTS]: new Error('socket hang up'),
        [WAITING]: new Error('socket hang up'),
      });
      await expect(adapter.listReturnFeed({ fromCursor: SAVED, limit: 30 })).rejects.toThrow();
    });

    it.each([
      ['older than 72 hours', `2026-12-28T11:59:00.000Z|e-0|${FIVE_MINUTES_AGO}`, '72 hours'],
      ['unreadable', 'e-0', 'cannot be read'],
    ])('should start from the newest event when the cursor is %s', async (_name, cursor, warning) => {
      const { adapter, calls } = await setup({
        [EVENTS]: events(returnEvent('e-9', 'VH-1009', '2026-12-31T11:40:00.000Z')),
        [WAITING]: listOf(returnRow()),
      });
      const feed = await adapter.listReturnFeed({ fromCursor: cursor, limit: 30 });
      expect(ids(feed)).toEqual([RETURN_ID]);
      expect(feed.nextCursor).toBe(`2026-12-31T11:40:00.000Z|e-9|${NOW}`);
      expect(calls[0]).toBe('GET /v1/orders/events?eventType=RETURN_CREATED&limit=1');
      expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining(warning));
    });
  });
});
