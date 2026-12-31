import { describe, it, expect, vi } from 'vitest';
import { createReturnsApi } from './returns.api';
import { RETURNS_MAX_LIMIT } from './returns.types';
import type { ReturnFilters } from './returns.types';

function envelope(): unknown {
  return {
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
    counts: { total: 0, orphan: 0, attributed: 0 },
  };
}

describe('createReturnsApi.list', () => {
  it('should send no query string when nothing is filtered or paged', async () => {
    const request = vi.fn().mockResolvedValue(envelope());

    await createReturnsApi(request).list();

    expect(request).toHaveBeenCalledWith('/returns');
  });

  it('should forward every declared filter', async () => {
    const request = vi.fn().mockResolvedValue(envelope());

    // Typed `Required<ReturnFilters>` so a filter added to the interface
    // without a matching `buildQuery` line is a compile error here rather
    // than a silently-dropped param discovered in production (#3280 review —
    // `segment`/`stage`/`money`/`reason`/`openedFrom`/`openedTo` were declared,
    // parsed from the URL, and re-rendered the page, but never reached the
    // server because `buildQuery` had no line for them).
    const filters: Required<ReturnFilters> = {
      bucket: 'orphan',
      sourceConnectionId: 'conn_1',
      salesSpaceId: 'space_1',
      internalOrderId: 'ol_order_1',
      createdFrom: '2026-01-01T00:00:00.000Z',
      createdTo: '2026-02-01T00:00:00.000Z',
      segment: 'all_open',
      stage: 'disposed',
      money: 'pending',
      reason: 'defective',
      openedFrom: '2026-01-05T00:00:00.000Z',
      openedTo: '2026-01-20T00:00:00.000Z',
      tab: 'todo',
      search: 'A-4471',
    };

    await createReturnsApi(request).list(filters, { limit: 20, offset: 40 });

    const [path] = request.mock.calls[0] as [string];
    const query = new URLSearchParams(path.split('?')[1]);
    for (const [key, value] of Object.entries(filters)) {
      expect(query.get(key)).toBe(value);
    }
    expect(query.get('limit')).toBe('20');
    expect(query.get('offset')).toBe('40');
  });

  it('should clamp an over-large limit rather than letting the backend 400 the page', async () => {
    const request = vi.fn().mockResolvedValue(envelope());

    await createReturnsApi(request).list(undefined, { limit: 500 });

    const [path] = request.mock.calls[0] as [string];
    expect(new URLSearchParams(path.split('?')[1]).get('limit')).toBe(String(RETURNS_MAX_LIMIT));
  });

  it('should report the paging the server applied, not the paging requested', async () => {
    // The controller fills its own defaults, so echoing the request would report
    // `limit: 0` for a call that omitted it while the server used 20.
    const request = vi.fn().mockResolvedValue({ ...(envelope() as object), limit: 20, offset: 0 });

    const result = await createReturnsApi(request).list();

    expect(result.limit).toBe(20);
  });

  it('should fall back to the requested paging when the server does not echo it', async () => {
    const request = vi
      .fn()
      .mockResolvedValue({ ...(envelope() as object), limit: null, offset: null });

    const result = await createReturnsApi(request).list(undefined, { limit: 20, offset: 40 });

    expect(result.limit).toBe(20);
    expect(result.offset).toBe(40);
  });
});

describe('createReturnsApi.getIngestionAvailability', () => {
  it('should read the availability fact', async () => {
    const request = vi.fn().mockResolvedValue({ configured: true, connectionIds: ['conn_1'] });

    const result = await createReturnsApi(request).getIngestionAvailability();

    expect(request).toHaveBeenCalledWith('/returns/ingestion-availability');
    expect(result).toEqual({ configured: true, connectionIds: ['conn_1'] });
  });

  it('should resolve null rather than configured: false for an unreadable response', async () => {
    const request = vi.fn().mockResolvedValue({ nonsense: true });

    expect(await createReturnsApi(request).getIngestionAvailability()).toBeNull();
  });
});

function proposalOutcome(overrides: Record<string, unknown> = {}): unknown {
  return { outcome: 'nothing-correctable', proposal: null, changeId: null, opened: false, ...overrides };
}

describe('createReturnsApi.getCorrectionProposal', () => {
  it('should GET the preview without a body', async () => {
    const request = vi.fn().mockResolvedValue(proposalOutcome());

    await createReturnsApi(request).getCorrectionProposal('ol_return_1');

    expect(request).toHaveBeenCalledWith('/returns/ol_return_1/correction-proposal');
    const init = (request.mock.calls[0] as [string, RequestInit?])[1];
    expect(init?.method ?? undefined).toBeUndefined();
  });

  it('should carry changeId and opened through, defaulting to null/false when absent', async () => {
    const request = vi.fn().mockResolvedValue({ outcome: 'nothing-correctable', proposal: null });

    const result = await createReturnsApi(request).getCorrectionProposal('ol_return_1');

    expect(result.changeId).toBeNull();
    expect(result.opened).toBe(false);
  });
});

describe('createReturnsApi.recordCorrectionProposal', () => {
  it('should POST to the same path with no body', async () => {
    const request = vi.fn().mockResolvedValue(proposalOutcome());

    await createReturnsApi(request).recordCorrectionProposal('ol_return_1');

    expect(request).toHaveBeenCalledWith('/returns/ol_return_1/correction-proposal', {
      method: 'POST',
    });
  });

  it('should report the recorded change id and whether it was freshly opened', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(proposalOutcome({ changeId: 'ol_order_change_1', opened: true }));

    const result = await createReturnsApi(request).recordCorrectionProposal('ol_return_1');

    expect(result.changeId).toBe('ol_order_change_1');
    expect(result.opened).toBe(true);
  });

  it('should report opened: false when an identical open proposal was reused', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(proposalOutcome({ changeId: 'ol_order_change_1', opened: false }));

    const result = await createReturnsApi(request).recordCorrectionProposal('ol_return_1');

    expect(result.opened).toBe(false);
  });
});

describe('createReturnsApi.disposeLine', () => {
  const disposed = {
    line: {
      id: 'line-1',
      quantityAdvised: 1,
      quantityReceived: 1,
      quantityRestocked: 1,
      quantityScrapped: 0,
      custodyState: 'disposed',
      moneyState: 'not_refundable',
      disposition: 'restock',
      receivedAt: null,
      disposedAt: null,
    },
    eventId: 'evt-1',
    restockBlocked: null,
  };

  it('should send retryBlocked when the operator retries a refused restock (#4624)', async () => {
    const request = vi.fn().mockResolvedValue(disposed);

    await createReturnsApi(request).disposeLine('ol_return_1', 'line-1', {
      quantity: 1,
      disposition: 'restock',
      retryBlocked: true,
    });

    const [, init] = request.mock.calls[0] as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ retryBlocked: true });
  });

  it('should leave retryBlocked out of an ordinary dispose', async () => {
    const request = vi.fn().mockResolvedValue(disposed);

    await createReturnsApi(request).disposeLine('ol_return_1', 'line-1', {
      quantity: 1,
      disposition: 'restock',
    });

    const [, init] = request.mock.calls[0] as [string, { body: string }];
    expect(JSON.parse(init.body)).not.toHaveProperty('retryBlocked');
  });
});

describe('createReturnsApi.record', () => {
  it('should send the over-return acknowledgement the operator gave (#4624)', async () => {
    const request = vi.fn().mockResolvedValue({
      returnId: 'r1',
      internalOrderId: 'o1',
      origin: 'operator_authored',
      openedAt: '2026-12-22T00:00:00.000Z',
    });
    await createReturnsApi(request).record({
      internalOrderId: 'o1',
      sourceConnectionId: 'c1',
      acknowledgeOverReturn: true,
      lines: [{ sku: 'A', reason: 'withdrawal', quantityAdvised: 2 }],
    });
    const body = JSON.parse((request.mock.calls[0] as [string, { body: string }])[1].body) as Record<string, unknown>;
    expect(body.acknowledgeOverReturn).toBe(true);
  });
});
