/**
 * Orders API query-string serialization tests.
 *
 * `buildQuery` is module-private, so it is exercised through the public client:
 * a recording `request` stub captures the path each method builds. This is the
 * first test of any `buildQuery` in the repo — the function silently DROPS a
 * filter it has no line for, which makes a missing line indistinguishable from a
 * backend that ignores the param (#2100 review).
 */
import { describe, expect, it, vi } from 'vitest';
import { createOrdersApi } from './orders.api';
import { SEND_TO_PACKING_BULK_MAX } from './order-bulk-actions.types';

function recordingApi(): { api: ReturnType<typeof createOrdersApi>; paths: string[] } {
  const paths: string[] = [];
  const request = vi.fn(async (path: string) => {
    paths.push(path);
    return { items: [], total: 0 } as never;
  });
  const requestBlob = vi.fn(async () => new Blob());
  return { api: createOrdersApi(request, requestBlob), paths };
}

describe('orders api — buildQuery', () => {
  it('serializes the sales-document block filter as an explicit boolean', async () => {
    const { api, paths } = recordingApi();

    await api.list({ salesDocumentBlocked: true }, { limit: 20, offset: 0 });

    expect(paths[0]).toContain('salesDocumentBlocked=true');
  });

  it('serializes an explicit false rather than dropping it', async () => {
    const { api, paths } = recordingApi();

    // The boolean needs a `!== undefined` guard rather than the truthy check the
    // string filters use, or `false` would silently mean "no filter" — a real
    // predicate the API accepts even though the UI does not currently emit it.
    await api.list({ salesDocumentBlocked: false }, { limit: 20, offset: 0 });

    expect(paths[0]).toContain('salesDocumentBlocked=false');
  });

  it('omits the param entirely when the filter is absent', async () => {
    const { api, paths } = recordingApi();

    await api.list({ health: 'synced' }, { limit: 20, offset: 0 });

    expect(paths[0]).toContain('health=synced');
    expect(paths[0]).not.toContain('salesDocumentBlocked');
  });

  it('carries every list filter it is given', async () => {
    const { api, paths } = recordingApi();

    await api.list(
      {
        sourceConnectionId: 'conn-1',
        health: 'needs_attention',
        slaState: 'overdue',
        fulfillmentState: 'not-shipped',
        salesDocumentBlocked: true,
        sort: 'dispatchBy',
        dir: 'asc',
      },
      { limit: 50, offset: 20 },
    );

    const query = paths[0];
    for (const expected of [
      'sourceConnectionId=conn-1',
      'health=needs_attention',
      'slaState=overdue',
      'fulfillmentState=not-shipped',
      'salesDocumentBlocked=true',
      'sort=dispatchBy',
      'dir=asc',
      'limit=50',
      'offset=20',
    ]) {
      expect(query).toContain(expected);
    }
  });

  it('does not leak the block filter into the summary scope', async () => {
    const { api, paths } = recordingApi();

    // The health summary is deliberately NOT self-filtered, so the aggregate
    // cannot be narrowed into a contradiction by the very filter it feeds.
    await api.statusSummary({ sourceConnectionId: 'conn-1' });

    expect(paths[0]).toContain('sourceConnectionId=conn-1');
    expect(paths[0]).not.toContain('salesDocumentBlocked');
  });
});


describe('orders api — packed writes (#2288)', () => {
  function recordingApiWithInit(): {
    api: ReturnType<typeof createOrdersApi>;
    calls: { path: string; init?: RequestInit }[];
  } {
    const calls: { path: string; init?: RequestInit }[] = [];
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return {} as never;
    });
    const requestBlob = vi.fn(async () => new Blob());
    return { api: createOrdersApi(request, requestBlob), calls };
  }

  it('POSTs to the packed sub-resource and encodes the order id', async () => {
    const { api, calls } = recordingApiWithInit();

    await api.markPacked('ol/order 1');

    expect(calls[0].path).toBe('/orders/ol%2Forder%201/packed');
    expect(calls[0].init?.method).toBe('POST');
  });

  it('DELETEs the same path to clear the mark', async () => {
    const { api, calls } = recordingApiWithInit();

    await api.unmarkPacked('ol_order_1');

    expect(calls[0].path).toBe('/orders/ol_order_1/packed');
    expect(calls[0].init?.method).toBe('DELETE');
  });
});

describe('orders api — buyer note (#3539)', () => {
  function recordingApiWithInit(): {
    api: ReturnType<typeof createOrdersApi>;
    calls: { path: string; init?: RequestInit }[];
  } {
    const calls: { path: string; init?: RequestInit }[] = [];
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return {} as never;
    });
    return { api: createOrdersApi(request, vi.fn(async () => new Blob())), calls };
  }

  it('POSTs to the buyer-note read marker and encodes the order id', async () => {
    const { api, calls } = recordingApiWithInit();

    await api.markBuyerNoteRead('ol/order 1');

    expect(calls[0].path).toBe('/orders/ol%2Forder%201/buyer-note/read');
    expect(calls[0].init?.method).toBe('POST');
  });

  it('serializes the hasBuyerNote filter, including false', async () => {
    const { api, paths } = recordingApi();

    await api.list({ hasBuyerNote: true }, { limit: 20, offset: 0 });
    await api.list({ hasBuyerNote: false }, { limit: 20, offset: 0 });
    await api.list({}, { limit: 20, offset: 0 });

    expect(paths[0]).toContain('hasBuyerNote=true');
    expect(paths[1]).toContain('hasBuyerNote=false');
    expect(paths[2]).not.toContain('hasBuyerNote');
  });
});

describe('orders api — lifecycle phase (#2310)', () => {
  it('serializes the phase filter', async () => {
    const { api, paths } = recordingApi();

    await api.list({ phase: 'blocked' }, { limit: 20, offset: 0 });

    expect(paths[0]).toContain('phase=blocked');
  });

  it('composes the phase filter with health rather than replacing it', async () => {
    const { api, paths } = recordingApi();

    // The two are orthogonal partitions (ADR-059) — a blocked order is usually
    // also `synced`, so both params must survive onto the wire together.
    await api.list({ health: 'synced', phase: 'blocked' }, { limit: 20, offset: 0 });

    expect(paths[0]).toContain('health=synced');
    expect(paths[0]).toContain('phase=blocked');
  });

  it('omits the phase param when no phase filter is applied', async () => {
    const { api, paths } = recordingApi();

    await api.list({ health: 'synced' }, { limit: 20, offset: 0 });

    expect(paths[0]).not.toContain('phase=');
  });

  it('reads the per-phase counts from /orders/lifecycle-summary', async () => {
    const { api, paths } = recordingApi();

    await api.lifecycleSummary({ sourceConnectionId: 'conn-1' });

    expect(paths[0]).toContain('/orders/lifecycle-summary');
    expect(paths[0]).toContain('sourceConnectionId=conn-1');
  });

  it('sends hidden=true to the summaries so the KPI cards match the hidden list (#4289)', async () => {
    const { api, paths } = recordingApi();

    await api.statusSummary({ hidden: true });
    await api.slaSummary({ hidden: true });
    await api.lifecycleSummary({ hidden: true });
    await api.statusSummary({});

    expect(paths[0]).toContain('hidden=true');
    expect(paths[1]).toContain('hidden=true');
    expect(paths[2]).toContain('hidden=true');
    expect(paths[3]).not.toContain('hidden');
  });

  it('sends the pipeline window only when given (#4552)', async () => {
    const { api, paths } = recordingApi();

    await api.pipelineSummary({
      from: '2026-12-12T23:00:00.000Z',
      to: '2026-12-13T23:00:00.000Z',
    });
    await api.pipelineSummary();

    expect(paths[0]).toBe(
      '/orders/pipeline-summary?from=2026-12-12T23%3A00%3A00.000Z&to=2026-12-13T23%3A00%3A00.000Z',
    );
    expect(paths[1]).toBe('/orders/pipeline-summary');
  });
});

describe('orders api — retryRouting (#3558)', () => {
  it('POSTs to the encoded retry-routing path', async () => {
    const request = vi.fn(async () => ({ internalOrderId: 'ol_order_1', jobId: 'j1' }) as never);
    const api = createOrdersApi(request, vi.fn(async () => new Blob()));

    const result = await api.retryRouting('ol_order_1');

    expect(request).toHaveBeenCalledWith('/orders/ol_order_1/retry-routing', { method: 'POST' });
    expect(result.jobId).toBe('j1');
  });
});

describe('orders api - post-import edits (#3544)', () => {
  function recordingRequests() {
    const calls: { path: string; init?: RequestInit }[] = [];
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return {} as never;
    });
    return { api: createOrdersApi(request, vi.fn(async () => new Blob())), calls };
  }

  it('should post each edit to its own endpoint with the body as sent', async () => {
    const { api, calls } = recordingRequests();

    await api.editOrderAddress('ol_order_1', { dryRun: true, address1: 'a', city: 'c', postalCode: 'p', country: 'PL' });
    await api.editOrderLines('ol_order_1', { lines: [{ orderLineId: 'l', quantity: 1 }] });
    await api.editOrderDeliveryMethod('ol_order_1', { methodId: 'dpd' });
    await api.editOrderDiscount('ol_order_1', { amount: '15.00' });

    expect(calls.map((c) => c.path)).toEqual([
      '/orders/ol_order_1/edits/address',
      '/orders/ol_order_1/edits/lines',
      '/orders/ol_order_1/edits/delivery-method',
      '/orders/ol_order_1/edits/discount',
    ]);
    expect(calls.every((c) => c.init?.method === 'POST')).toBe(true);
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ dryRun: true, country: 'PL' });
    expect(JSON.parse(String(calls[3].init?.body))).toEqual({ amount: '15.00' });
  });

  it('should confirm a change with no body unless one is given', async () => {
    const { api, calls } = recordingRequests();

    await api.confirmOrderChange('ol_order_1', 'change_1');
    await api.confirmOrderChange('ol_order_1', 'change_2', { acknowledgeAboveCeiling: true });

    expect(calls[0].init).toEqual({ method: 'POST' });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ acknowledgeAboveCeiling: true });
  });
});

describe('orders api — bulk send to packing (#4463)', () => {
  it('splits a large selection into batches the backend accepts and merges the answers', async () => {
    const bodies: { orderIds: string[]; takeOverFromShop?: boolean }[] = [];
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { orderIds: string[] };
      bodies.push(body);
      return {
        total: body.orderIds.length,
        routed: body.orderIds.length,
        alreadyRouted: 0,
        held: 0,
        skipped: 0,
        refused: 0,
        notFound: 0,
        failed: 0,
        results: body.orderIds.map((orderId) => ({ orderId, outcome: 'routed' })),
      } as never;
    });
    const api = createOrdersApi(request, vi.fn(async () => new Blob()));
    const ids = Array.from({ length: SEND_TO_PACKING_BULK_MAX * 2 + 1 }, (_, i) => `o${String(i)}`);

    const result = await api.bulkSendToPacking(ids, { takeOverFromShop: true });

    expect(bodies.map((b) => b.orderIds.length)).toEqual([
      SEND_TO_PACKING_BULK_MAX,
      SEND_TO_PACKING_BULK_MAX,
      1,
    ]);
    expect(bodies.every((b) => b.takeOverFromShop === true)).toBe(true);
    expect(result.total).toBe(ids.length);
    expect(result.routed).toBe(ids.length);
    expect(result.results.map((r) => r.orderId)).toEqual(ids);
  });

  it('should keep the batches already sent when a later one fails', async () => {
    let call = 0;
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      call += 1;
      if (call === 2) throw new Error('Network error');
      const body = JSON.parse(String(init?.body)) as { orderIds: string[] };
      return {
        total: body.orderIds.length,
        routed: body.orderIds.length,
        alreadyRouted: 0,
        held: 0,
        skipped: 0,
        refused: 0,
        notFound: 0,
        failed: 0,
        results: body.orderIds.map((orderId) => ({ orderId, outcome: 'routed' })),
      } as never;
    });
    const api = createOrdersApi(request, vi.fn(async () => new Blob()));
    const ids = Array.from({ length: SEND_TO_PACKING_BULK_MAX * 2 + 1 }, (_, i) => `o${String(i)}`);

    const result = await api.bulkSendToPacking(ids);

    expect(request).toHaveBeenCalledTimes(2);
    expect(result.total).toBe(ids.length);
    expect(result.routed).toBe(SEND_TO_PACKING_BULK_MAX);
    expect(result.failed).toBe(SEND_TO_PACKING_BULK_MAX + 1);
    expect(result.results.at(-1)).toEqual({ orderId: ids.at(-1), outcome: 'failed', reason: 'not-sent' });
  });

  it('should fail the whole request when the first batch fails', async () => {
    const request = vi.fn(async () => {
      throw new Error('Network error');
    });
    const api = createOrdersApi(request as never, vi.fn(async () => new Blob()));

    await expect(api.bulkSendToPacking(['o1'])).rejects.toThrow('Network error');
  });
});
