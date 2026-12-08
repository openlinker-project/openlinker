/**
 * SalesDocumentsBatchesScreen tests (#4437)
 *
 * @module features/sales-documents/components
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { Connection } from '../../connections';
import type {
  BatchOverview,
  BatchQueueEntry,
  BatchRun,
  BatchRunDetail,
} from '../api/sales-document-batch.types';
import { BIURO, KASA, SHOP, VIEWER, connection } from './sales-documents-screens-test-fixtures';
import { SalesDocumentsBatchesScreen } from './sales-documents-batches-screen';

const BATCHED = connection({
  ...BIURO,
  id: 'biuro',
  config: { invoicing: { triggerModel: 'batched' } },
});

function entry(id: string, kind = 'invoice'): BatchQueueEntry {
  return {
    orderId: id,
    sourceConnectionId: 'shop',
    documentKind: kind,
    placedAt: '2026-12-04T13:02:00.000Z',
    totalAmount: 612,
    currency: 'PLN',
    isB2b: true,
    orderNumber: `SKL-${id}`,
    buyerName: `Buyer ${id}`,
  };
}

function run(over: Partial<BatchRun> & { id: string }): BatchRun {
  return {
    connectionId: 'biuro',
    trigger: 'schedule',
    documentKinds: ['invoice'],
    segment: 'all',
    slotAt: null,
    status: 'completed',
    failureReason: null,
    eligibleCount: 9,
    enqueuedCount: 9,
    blockedCount: 0,
    startedAt: '2026-12-03T22:00:00.000Z',
    finishedAt: '2026-12-03T22:01:22.000Z',
    ...over,
  };
}

const OVERVIEW: BatchOverview = {
  connectionId: 'biuro',
  schedules: [
    {
      documentKind: 'invoice',
      batched: true,
      frequency: 'daily',
      time: '23:00',
      everyHours: null,
      timeZone: 'Europe/Warsaw',
      nextSlots: [{ segment: 'all', slotAt: '2099-12-07T22:00:00.000Z' }],
    },
  ],
  queueCounts: { invoice: 2 },
  runningRun: null,
};

const PARTIAL = run({ id: 'r2', eligibleCount: 3, enqueuedCount: 2, blockedCount: 1 });
const DETAIL: BatchRunDetail = {
  run: PARTIAL,
  items: [
    {
      orderId: 'o9',
      documentKind: 'invoice',
      result: 'blocked',
      outcome: 'blocked',
      blockReason: null,
      orderNumber: 'ALG-88190',
      buyerName: 'Marta Lis',
      documentNumber: null,
    },
  ],
};

function api(
  options: {
    provider?: Connection;
    queue?: BatchQueueEntry[];
    runs?: BatchRun[];
    update?: Mock;
    startRun?: Mock;
    updateConfig?: Mock;
  } = {}
): ReturnType<typeof createMockApiClient> {
  const provider = options.provider ?? BATCHED;
  return createMockApiClient({
    connections: {
      list: vi.fn().mockResolvedValue([SHOP, provider]),
      getById: vi.fn().mockResolvedValue(provider),
      update: options.update ?? vi.fn().mockResolvedValue(provider),
    },
    salesDocumentBatch: {
      getOverview: vi.fn().mockResolvedValue(OVERVIEW),
      getQueue: vi
        .fn()
        .mockResolvedValue({ items: options.queue ?? [entry('1'), entry('2')], nextCursor: null }),
      listRuns: vi
        .fn()
        .mockResolvedValue({ runs: options.runs ?? [PARTIAL, run({ id: 'r1' })], total: 2 }),
      getRun: vi.fn().mockResolvedValue(DETAIL),
      startRun: options.startRun ?? vi.fn().mockResolvedValue({ jobId: 'job-1' }),
    },
  });
}

function render(apiClient = api(), viewer = false, connectionId = 'biuro'): void {
  renderWithProviders(<SalesDocumentsBatchesScreen connectionId={connectionId} />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(viewer ? VIEWER : undefined),
  });
}

describe('SalesDocumentsBatchesScreen', () => {
  afterEach(cleanup);

  it('should show the next batch with the queue and the last run refusal as a blocked row', async () => {
    render();
    expect(await screen.findByRole('heading', { name: 'Biuro Nowak: batches' })).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Orders in the next batch' });
    expect(within(table).getByText('SKL-1')).toBeTruthy();
    expect(within(table).getByText('ALG-88190')).toBeTruthy();
    expect(within(table).getByText('waits for a fix')).toBeTruthy();
    expect(screen.getByText('documents in the next batch')).toBeTruthy();
    expect(screen.getByText(/1 order waits for a fix and will not join the batch/)).toBeTruthy();
  });

  it('should filter the queue to the blocked orders', async () => {
    render();
    const table = await screen.findByRole('table', { name: 'Orders in the next batch' });
    await within(table).findByText('ALG-88190');
    fireEvent.click(screen.getByRole('button', { name: /^Blocked/ }));
    expect(within(table).queryByText('SKL-1')).toBeNull();
    expect(within(table).getByText('ALG-88190')).toBeTruthy();
  });

  it('should start a run with Run now', async () => {
    const startRun = vi.fn().mockResolvedValue({ jobId: 'job-1' });
    render(api({ startRun }));
    fireEvent.click(await screen.findByRole('button', { name: 'Run now' }));
    await waitFor(() => expect(startRun).toHaveBeenCalled());
  });

  it('should say nothing waits when the queue is empty', async () => {
    render(api({ queue: [], runs: [] }));
    expect(await screen.findByText('Nothing waits for the next batch')).toBeTruthy();
  });

  it('should offer to switch to batches when the connection does not issue in batches', async () => {
    const update = vi.fn().mockResolvedValue(BIURO);
    render(api({ provider: BIURO, update }));
    expect(await screen.findByText('Biuro Nowak issues manually right now.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run now' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Set to batches' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(JSON.stringify(update.mock.calls[0][1])).toContain('batched');
  });

  it('should hold the run on a connection that needs reconnecting', async () => {
    render(api({ provider: { ...BATCHED, status: 'needs_reauth' } }));
    expect(await screen.findByText('Biuro Nowak needs reconnecting')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Run now' })).toHaveProperty('disabled', true);
  });

  it('should save the schedule for the chosen kind', async () => {
    const update = vi.fn().mockResolvedValue(BATCHED);
    render(api({ update }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Schedule' }));
    expect(screen.getByText('When to issue invoices')).toBeTruthy();
    expect(screen.getByText(/^Next batches:/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Every few hours/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(JSON.stringify(update.mock.calls[0][1])).toContain('every-n-hours');
    expect(await screen.findByText('Saved the invoice schedule.')).toBeTruthy();
  });

  it('should offer a kind switch on a connection issuing both kinds', async () => {
    render(
      api({ provider: { ...KASA, config: { invoicing: { triggerModel: 'batched' } } } }),
      false,
      'kasa'
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Schedule' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Receipts' }));
    expect(screen.getByText('When to issue receipts')).toBeTruthy();
  });

  it('should lock the schedule for a read-only role', async () => {
    render(api(), true);
    fireEvent.click(await screen.findByRole('tab', { name: 'Schedule' }));
    expect(screen.getByText('The schedule is changed by an administrator.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save schedule' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
  });

  it('should list runs and expand the failures of a run with errors', async () => {
    render();
    fireEvent.click(await screen.findByRole('tab', { name: 'History' }));
    const list = await screen.findByRole('list', { name: 'Runs, newest first' });
    expect(within(list).getByText('with errors')).toBeTruthy();
    expect(within(list).getByText('issued')).toBeTruthy();
    expect(within(list).getByText('2 of 3 orders, 1 error')).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Errors' }));
    expect(await within(list).findByRole('link', { name: /open order/i })).toBeTruthy();
  });

  it('should say there were no batches yet when the history is empty', async () => {
    render(api({ runs: [] }));
    fireEvent.click(await screen.findByRole('tab', { name: 'History' }));
    expect(await screen.findByText('No batches yet')).toBeTruthy();
  });
});
