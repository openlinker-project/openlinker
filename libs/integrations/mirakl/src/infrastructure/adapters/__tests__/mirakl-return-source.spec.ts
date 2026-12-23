/**
 * Mirakl Return Source: unit tests
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters
 */
import {
  FEED_OVERLAP_MS,
  FEED_READ_LAG_MS,
} from '../../../domain/policies/mirakl-order-feed.policy';
import { InMemoryCacheAdapter } from '@openlinker/shared/cache/testing';
import type { IMiraklHttpClient } from '../../http/mirakl-http-client.interface';
import type { MiraklRequestOptions } from '../../http/mirakl-http-client.types';
import { MiraklReturnSource } from '../mirakl-return-source';
import { buildMiraklOrder } from './mirakl-order.fixture';
import { buildMiraklReturn } from './mirakl-return.fixture';

const NOW = new Date('2026-11-23T12:00:00.000Z');

function source(get: jest.Mock, cache?: InMemoryCacheAdapter): MiraklReturnSource {
  return new MiraklReturnSource(
    'conn-1',
    { get } as unknown as IMiraklHttpClient,
    () => NOW,
    cache
  );
}

describe('MiraklReturnSource.listReturnFeed', () => {
  it('should read a closed last-updated window and emit one item per change', async () => {
    const get = jest.fn().mockResolvedValue({
      status: 200,
      data: { data: [buildMiraklReturn(), buildMiraklReturn()], next_page_token: null },
    });

    const feed = await source(get).listReturnFeed({
      fromCursor: '2026-11-23T11:00:00.000Z',
      limit: 100,
    });

    const to = new Date(NOW.getTime() - FEED_READ_LAG_MS).toISOString();
    expect(get).toHaveBeenCalledWith('/api/returns', {
      queryParams: {
        return_last_updated_from: new Date(
          Date.parse('2026-11-23T11:00:00.000Z') - FEED_OVERLAP_MS
        ).toISOString(),
        return_last_updated_to: to,
        limit: 100,
        page_token: undefined,
      },
    });
    expect(feed).toEqual({
      items: [
        {
          externalReturnId: 'R-1001',
          externalOrderId: '1001-A',
          occurredAt: '2026-11-23T10:05:00Z',
          eventKey: 'R-1001:2026-11-23T10:05:00Z',
        },
      ],
      nextCursor: to,
    });
  });
});

describe('MiraklReturnSource.listReturnFeed window halving', () => {
  it('should halve against fromCursor and never move nextCursor behind it', async () => {
    const fromCursor = '2026-11-23T11:58:30.000Z';
    const get = jest.fn().mockResolvedValue({
      status: 200,
      data: { data: [buildMiraklReturn()], next_page_token: 'tok' },
    });

    const feed = await source(get).listReturnFeed({ fromCursor, limit: 100 });

    expect(Date.parse(String(feed.nextCursor))).toBeGreaterThanOrEqual(Date.parse(fromCursor));
    // Converges on the cursor floor in a handful of halvings, not the full
    // MAX_WINDOW_HALVINGS ladder (which the un-floored bug ran to every time).
    expect(get.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it('should stop halving (never re-read the same window) once it reaches the floor', async () => {
    const fromCursor = '2026-11-23T11:58:30.000Z';
    const windows: string[] = [];
    const get = jest.fn((_path: string, options?: MiraklRequestOptions) => {
      windows.push(String(options?.queryParams?.return_last_updated_to));
      return Promise.resolve({
        status: 200,
        data: { data: [buildMiraklReturn()], next_page_token: 'tok' },
      });
    });

    await source(get).listReturnFeed({ fromCursor, limit: 100 });

    // Every window end is distinct (the window actually shrank each call);
    // the old bug re-read the identical window forever once it under/overshot
    // FEED_MIN_ADVANCE_MS, which this would catch as a duplicate entry.
    expect(windows.length).toBeGreaterThan(1);
    expect(new Set(windows).size).toBe(windows.length);
  });
});

describe('MiraklReturnSource.getReturn', () => {
  it('should read the return by id and its order for the line SKUs', async () => {
    const get = jest.fn((path: string, options?: MiraklRequestOptions) =>
      Promise.resolve(
        path === '/api/returns'
          ? { status: 200, data: { data: [buildMiraklReturn()] } }
          : {
              status: 200,
              data: {
                orders: [
                  buildMiraklOrder({
                    order_lines: [{ order_line_id: '1001-A-1', offer_sku: 'SKU-1' }],
                  }),
                ],
                total_count: options?.queryParams?.order_ids ? 1 : 0,
              },
            }
      )
    );

    const incoming = await source(get).getReturn({ externalReturnId: 'R-1001' });

    expect(get).toHaveBeenCalledWith('/api/returns', { queryParams: { return_id: 'R-1001' } });
    expect(incoming.lines[0]).toMatchObject({ sku: 'SKU-1' });
  });

  it('should still map the return when its order cannot be read', async () => {
    const get = jest.fn((path: string) =>
      path === '/api/returns'
        ? Promise.resolve({ status: 200, data: { data: [buildMiraklReturn()] } })
        : Promise.reject(new Error('down'))
    );

    expect((await source(get).getReturn({ externalReturnId: 'R-1001' })).lines).toHaveLength(1);
  });

  it('should answer a missing return with a 404 core counts as not found', async () => {
    const get = jest.fn().mockResolvedValue({ status: 200, data: { data: [] } });

    await expect(source(get).getReturn({ externalReturnId: 'gone' })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('should declare the terminal states', () => {
    expect(source(jest.fn()).terminalRawStatuses).toEqual(['CLOSED', 'REFUSED', 'CANCELED']);
  });
});

describe('MiraklReturnSource RT11 calls', () => {
  function routedGet(): jest.Mock {
    return jest.fn((path: string) =>
      Promise.resolve(
        path === '/api/returns'
          ? { status: 200, data: { data: [buildMiraklReturn()], next_page_token: null } }
          : { status: 200, data: { orders: [buildMiraklOrder()], total_count: 1 } }
      )
    );
  }

  function returnCalls(get: jest.Mock): number {
    return get.mock.calls.filter(([path]) => path === '/api/returns').length;
  }

  it('should answer a return the feed just read without another RT11 call', async () => {
    const get = routedGet();
    const cache = new InMemoryCacheAdapter();
    const returns = source(get, cache);

    await returns.listReturnFeed({ fromCursor: '2026-11-23T11:00:00.000Z', limit: 100 });
    const incoming = await returns.getReturn({ externalReturnId: 'R-1001' });

    expect(incoming.externalReturnId).toBe('R-1001');
    expect(returnCalls(get)).toBe(1);
  });

  it('should call RT11 live on a second read once the feed-served entry is consumed', async () => {
    const get = routedGet();
    const cache = new InMemoryCacheAdapter();
    const returns = source(get, cache);

    await returns.listReturnFeed({ fromCursor: '2026-11-23T11:00:00.000Z', limit: 100 });
    // Served from the feed's cache, which also consumes the entry.
    await returns.getReturn({ externalReturnId: 'R-1001' });
    // statusSync / a manual re-sync: the entry is gone, so this must be live.
    const second = await returns.getReturn({ externalReturnId: 'R-1001' });

    expect(second.externalReturnId).toBe('R-1001');
    // The feed's own read, plus the second getReturn's own RT11 call.
    expect(returnCalls(get)).toBe(2);
    expect(cache.size()).toBe(0);
  });

  it('should call RT11 for a return the feed did not read', async () => {
    const get = routedGet();

    await source(get, new InMemoryCacheAdapter()).getReturn({ externalReturnId: 'R-1001' });

    expect(returnCalls(get)).toBe(1);
  });

  it('should call RT11 when the cache cannot be read', async () => {
    const get = routedGet();
    const cache = new InMemoryCacheAdapter();
    jest.spyOn(cache, 'get').mockRejectedValue(new Error('redis down'));

    const incoming = await source(get, cache).getReturn({ externalReturnId: 'R-1001' });

    expect(incoming.externalReturnId).toBe('R-1001');
    expect(returnCalls(get)).toBe(1);
  });
});
