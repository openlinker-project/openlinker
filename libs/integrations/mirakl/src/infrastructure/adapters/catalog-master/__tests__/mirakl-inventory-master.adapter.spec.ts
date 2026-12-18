/**
 * Mirakl Inventory Master Adapter: unit tests (#4284)
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters/catalog-master
 */
import { MasterProductNotFoundError } from '@openlinker/core/products';
import type { SyncLockPort } from '@openlinker/core/sync';
import type { CachePort } from '@openlinker/shared/cache';
import { isRequestNotSentError } from '@openlinker/shared/http';
import { MiraklOfferWrite } from '../../../../domain/entities/mirakl-offer-write.entity';
import { MiraklRateLimitException } from '../../../../domain/exceptions/mirakl-rate-limit.exception';
import { MiraklStockChangeNotSupportedException } from '../../../../domain/exceptions/mirakl-stock-change-not-supported.exception';
import { MiraklNotSupportedException } from '../../../../domain/exceptions/mirakl-not-supported.exception';
import type { MiraklOfferWriteRepositoryPort } from '../../../../domain/ports/mirakl-offer-write-repository.port';
import type {
  MiraklOfferWriteKind,
  MiraklOfferWriteStatus,
} from '../../../../domain/types/mirakl-offer-write.types';
import type { IMiraklImportTracker } from '../../../imports/mirakl-import-tracker.interface';
import { encodeMiraklStockQueueValue } from '../../../../domain/policies/mirakl-master-stock.policy';
import { MiraklInventoryMasterAdapter } from '../mirakl-inventory-master.adapter';
import { MiraklOfferReader } from '../mirakl-offer-reader';
import { CONNECTION_ID, fakeIdentity, fakeOffers } from './mirakl-master.fixture';

const NOW = new Date('2026-11-23T12:00:00.000Z');

/** Core reads this shape as "refused, nothing written" (correction) and "retry" (sale decrement). */
function expectNothingQueued(error: unknown): void {
  expect(error).toBeInstanceOf(MiraklStockChangeNotSupportedException);
  expect((error as Error).name).toMatch(/NotSupported(Exception|Error)?$/);
  expect(isRequestNotSentError(error)).toBe(true);
}

function memoryCache(): CachePort {
  const store = new Map<string, unknown>();
  return {
    get: <T>(key: string): Promise<T | null> => Promise.resolve((store.get(key) as T) ?? null),
    set: <T>(key: string, value: T): Promise<void> => {
      store.set(key, value);
      return Promise.resolve();
    },
    delete: (key: string): Promise<void> => {
      store.delete(key);
      return Promise.resolve();
    },
  } as unknown as CachePort;
}

interface QueuedRow {
  offerSku: string;
  value: string;
  status: MiraklOfferWriteStatus;
}

type MemoryQueue = MiraklOfferWriteRepositoryPort & {
  rows: QueuedRow[];
  failNextRecord: () => void;
};

/** The write queue in memory: one pending row per offer, replaced in place. */
function memoryQueue(): MemoryQueue {
  const rows: QueuedRow[] = [];
  let failNext = false;
  return {
    rows,
    failNextRecord: (): void => {
      failNext = true;
    },
    recordPending: (
      _connectionId: string,
      _kind: string,
      values: ReadonlyArray<{ offerSku: string; value: string }>
    ): Promise<void> => {
      if (failNext) {
        failNext = false;
        return Promise.reject(new Error('db down'));
      }
      for (const value of values) {
        const pending = rows.find(
          (row) => row.offerSku === value.offerSku && row.status === 'pending'
        );
        if (pending) {
          pending.value = value.value;
        } else {
          rows.push({ offerSku: value.offerSku, value: value.value, status: 'pending' });
        }
      }
      return Promise.resolve();
    },
    findLatest: (_connectionId: string, _kind: string, sku: string): Promise<QueuedRow | null> =>
      Promise.resolve([...rows].reverse().find((row) => row.offerSku === sku) ?? null),
  } as unknown as MemoryQueue;
}

/** A queued stock row as the adapter writes it: the target and the delta behind it. */
function queued(target: number, delta: number, status: MiraklOfferWriteStatus = 'pending'): QueuedRow {
  return { offerSku: 'A', value: encodeMiraklStockQueueValue(target, delta), status };
}

interface SetupOptions {
  quantity?: number;
  cache?: CachePort;
  lock?: SyncLockPort;
  now?: () => Date;
  /** `null` builds the adapter without a queue. */
  queue?: MemoryQueue | null;
}

function setup(options: SetupOptions = {}): {
  adapter: MiraklInventoryMasterAdapter;
  http: ReturnType<typeof fakeOffers>;
  queue: MemoryQueue;
} {
  const http = fakeOffers([{ shop_sku: 'A', quantity: options.quantity ?? 10 }]);
  const { identity } = fakeIdentity();
  const queue = options.queue ?? memoryQueue();
  const adapter = new MiraklInventoryMasterAdapter({
    connectionId: CONNECTION_ID,
    brand: 'Empik',
    httpClient: http.client,
    importTracker: {} as unknown as IMiraklImportTracker,
    writes: options.queue === null ? undefined : queue,
    reader: new MiraklOfferReader(http.client),
    identity,
    cache: options.cache,
    lock: options.lock,
    now: options.now ?? ((): Date => NOW),
    sleep: () => Promise.resolve(),
  });
  return { adapter, http, queue };
}

describe('MiraklInventoryMasterAdapter reads', () => {
  it('should report the offer quantity as a pooled position of its single variant', async () => {
    const { adapter } = setup({ quantity: 6 });

    await expect(adapter.listInventory('ol_product_A')).resolves.toEqual([
      {
        id: 'ol_inventory_stock:A',
        productId: 'ol_product_A',
        variantId: 'ol_productvariant_A',
        quantity: 6,
        reserved: 0,
        available: 6,
      },
    ]);
    await expect(adapter.getAvailableQuantity('ol_product_A')).resolves.toBe(6);
  });

  it('should report the fresh OF21 number plus the delta still waiting to be sent', async () => {
    const { adapter, queue } = setup({ quantity: 10 });
    queue.rows.push(queued(4, -6));

    await expect(adapter.getAvailableQuantity('ol_product_A')).resolves.toBe(4);
  });

  it('should keep overlaying the queued target for a sent write not yet settled', async () => {
    const { adapter, queue } = setup({ quantity: 10 });
    queue.rows.push(queued(4, -6, 'submitted'));

    await expect(adapter.getAvailableQuantity('ol_product_A')).resolves.toBe(4);
  });

  it('should report a missing offer as deleted at the master', async () => {
    const { adapter } = setup();

    await expect(adapter.getInventory('ol_product_Z')).rejects.toBeInstanceOf(
      MasterProductNotFoundError
    );
  });
});

describe('MiraklInventoryMasterAdapter.adjustInventory', () => {
  it('should read the live quantity and queue current + delta, sending nothing itself', async () => {
    const { adapter, http, queue } = setup({ quantity: 10 });

    const result = await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -3 });

    expect(http.get).toHaveBeenCalledWith('/api/offers', {
      queryParams: { sku: 'A', max: 100 },
    });
    expect(http.postFile).not.toHaveBeenCalled();
    expect(queue.rows).toEqual([queued(7, -3)]);
    expect(result).toMatchObject({
      quantity: 7,
      available: 7,
      adjustmentOutcome: { disposition: 'applied', idempotency: 'not_requested', appliedAt: null },
    });
  });

  it('should clamp a removal past zero', async () => {
    const { adapter, queue } = setup({ quantity: 2 });

    const result = await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -5 });

    expect(queue.rows[0]).toEqual(queued(0, -5));
    expect(result.quantity).toBe(0);
  });

  it('should sum the deltas not yet sent', async () => {
    const { adapter, queue } = setup({ quantity: 10 });

    await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -1 });
    await adapter.adjustInventory({ productId: 'ol_product_A', quantity: 3 });

    expect(queue.rows).toEqual([queued(12, 2)]);
  });

  it('should keep a sale Empik made itself when another change follows, ending at 6', async () => {
    const { adapter, http, queue } = setup({ quantity: 10 });
    await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -1 });
    // Empik sells 2 before the queued -1 is sent: OF21 is 8 now.
    Object.assign(http.offers[0], { quantity: 8 });

    const result = await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -1 });

    expect(queue.rows).toEqual([queued(6, -2)]);
    expect(result.quantity).toBe(6);
  });

  it('should sum a sent write not yet settled too, instead of trusting fresh OF21 alone', async () => {
    const { adapter, queue } = setup({ quantity: 7 });
    queue.rows.push(queued(9, -1, 'submitted'));

    await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -1 });

    expect(queue.rows.at(-1)).toEqual(queued(5, -2));
  });

  it('should trust OF21 again once the write is settled', async () => {
    const { adapter, queue } = setup({ quantity: 9 });
    queue.rows.push(queued(8, -2, 'applied'));

    await adapter.adjustInventory({ productId: 'ol_product_A', quantity: -1 });

    expect(queue.rows.at(-1)).toEqual(queued(8, -1));
  });

  it('should apply a key once and answer a repeat as deduplicated', async () => {
    const { adapter, queue } = setup({ quantity: 10, cache: memoryCache() });

    const first = await adapter.adjustInventory({
      productId: 'ol_product_A',
      quantity: -2,
      idempotencyKey: 'sale:1',
    });
    const second = await adapter.adjustInventory({
      productId: 'ol_product_A',
      quantity: -2,
      idempotencyKey: 'sale:1',
    });

    expect(queue.rows).toEqual([queued(8, -2)]);
    expect(first.adjustmentOutcome).toMatchObject({
      disposition: 'applied',
      idempotency: 'honoured',
    });
    expect(second.adjustmentOutcome).toMatchObject({
      disposition: 'deduplicated',
      idempotency: 'honoured',
    });
    expect(second.quantity).toBe(8);
  });

  it('should not report in_doubt when remembering the applied key fails (#4284 review)', async () => {
    const cache = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockRejectedValue(new Error('redis down')),
      delete: jest.fn(),
    } as unknown as CachePort;
    const { adapter, queue } = setup({ quantity: 10, cache });

    const result = await adapter.adjustInventory({
      productId: 'ol_product_A',
      quantity: -2,
      idempotencyKey: 'sale:1',
    });

    expect(result.adjustmentOutcome).toMatchObject({
      disposition: 'applied',
      idempotency: 'honoured',
    });
    expect(queue.rows).toEqual([queued(8, -2)]);
  });

  it('should not record the key when queueing fails', async () => {
    const queue = memoryQueue();
    const { adapter } = setup({ quantity: 10, cache: memoryCache(), queue });
    queue.failNextRecord();

    await expect(
      adapter.adjustInventory({ productId: 'ol_product_A', quantity: -2, idempotencyKey: 'k' })
    ).rejects.toThrow('db down');
    const retry = await adapter.adjustInventory({
      productId: 'ol_product_A',
      quantity: -2,
      idempotencyKey: 'k',
    });

    expect(retry.adjustmentOutcome?.disposition).toBe('applied');
    expect(queue.rows).toEqual([queued(8, -2)]);
  });

  it('should report a key as unsupported without a cache', async () => {
    const { adapter } = setup();

    const result = await adapter.adjustInventory({
      productId: 'ol_product_A',
      quantity: 1,
      idempotencyKey: 'k',
    });

    expect(result.adjustmentOutcome?.idempotency).toBe('unsupported');
  });

  it('should refuse to write without the queue rather than send directly', async () => {
    const { adapter, http } = setup({ queue: null });

    const error = await adapter
      .adjustInventory({ productId: 'ol_product_A', quantity: 1 })
      .catch((e: unknown) => e);

    expectNothingQueued(error);
    expect(http.postFile).not.toHaveBeenCalled();
  });

  it('should report a failed OF21 read as a change that queued nothing', async () => {
    const { adapter, http, queue } = setup();
    http.get.mockRejectedValueOnce(new MiraklRateLimitException('slow down'));

    const error = await adapter
      .adjustInventory({ productId: 'ol_product_A', quantity: -1 })
      .catch((e: unknown) => e);

    expectNothingQueued(error);
    expect(queue.rows).toEqual([]);
  });

  it('should report an unmapped product as a change that queued nothing', async () => {
    const { adapter } = setup();

    const error = await adapter
      .adjustInventory({ productId: 'other', quantity: -1 })
      .catch((e: unknown) => e);

    expectNothingQueued(error);
  });

  it('should keep a deleted offer a not-found refusal', async () => {
    const { adapter } = setup();

    await expect(
      adapter.adjustInventory({ productId: 'ol_product_Z', quantity: -1 })
    ).rejects.toBeInstanceOf(MasterProductNotFoundError);
  });

  it('should report a lock that cannot be taken as a change that queued nothing', async () => {
    const lock = {
      acquire: jest.fn().mockRejectedValue(new Error('redis down')),
      release: jest.fn(),
      extend: jest.fn(),
    } as unknown as SyncLockPort;
    const { adapter, queue } = setup({ lock });

    const error = await adapter
      .adjustInventory({ productId: 'ol_product_A', quantity: 1 })
      .catch((e: unknown) => e);

    expectNothingQueued(error);
    expect(queue.rows).toEqual([]);
  });

  it('should hold the per-offer lock around the read and the queue write', async () => {
    const acquire = jest.fn().mockResolvedValue('token');
    const release = jest.fn().mockResolvedValue(true);
    const lock = { acquire, release, extend: jest.fn() } as unknown as SyncLockPort;
    const { adapter } = setup({ lock });

    await adapter.adjustInventory({ productId: 'ol_product_A', quantity: 1 });

    expect(acquire).toHaveBeenCalledWith(`mirakl:master-stock:${CONNECTION_ID}:A`, 30_000);
    expect(release).toHaveBeenCalledWith(`mirakl:master-stock:${CONNECTION_ID}:A`, 'token');
  });

  it('should queue nothing when the lock stays taken', async () => {
    const lock = {
      acquire: jest.fn().mockResolvedValue(null),
      release: jest.fn(),
      extend: jest.fn(),
    } as unknown as SyncLockPort;
    let tick = NOW.getTime();
    const { adapter, queue } = setup({
      lock,
      now: () => {
        tick += 1_000;
        return new Date(tick);
      },
    });

    const error = await adapter
      .adjustInventory({ productId: 'ol_product_A', quantity: 1 })
      .catch((e: unknown) => e);

    expectNothingQueued(error);
    expect(queue.rows).toEqual([]);
  });

  it('should refuse to hold stock', async () => {
    const { adapter } = setup();

    await expect(adapter.reserveInventory('ol_product_A', 1, 'o1')).rejects.toBeInstanceOf(
      MiraklNotSupportedException
    );
  });
});

// ─── reconcilePendingQuantityAcks: freeze + per-offer lock (#4284 review) ────

interface ReconcileQueue extends MiraklOfferWriteRepositoryPort {
  rows: MiraklOfferWrite[];
}

/** One `mirakl_offer_writes` row, matching the entity's positional constructor. */
function writeAt(
  overrides: Partial<{
    id: string;
    offerSku: string;
    value: string;
    status: MiraklOfferWriteStatus;
    importId: string | null;
    version: number;
    error: string | null;
  }> = {}
): MiraklOfferWrite {
  return new MiraklOfferWrite(
    overrides.id ?? 'id-A',
    CONNECTION_ID,
    'stock',
    overrides.offerSku ?? 'A',
    overrides.value ?? '0',
    null,
    overrides.status ?? 'pending',
    overrides.importId ?? null,
    overrides.version ?? 1,
    overrides.error ?? null,
    NOW,
    NOW
  );
}

/**
 * A full in-memory `mirakl_offer_writes` queue for the reconcile-pass tests
 * below: unlike `memoryQueue()` above, `markSubmitted`/`failPending` only
 * touch a row still at the VERSION read - the compare-and-set the real
 * repository enforces - so a row a concurrent `adjustInventory` call replaced
 * mid-flight is correctly left untouched rather than silently overwritten.
 */
function reconcileQueue(): ReconcileQueue {
  const rows: MiraklOfferWrite[] = [];
  let nextId = 1;
  const cas = (
    writes: readonly MiraklOfferWrite[],
    apply: (row: MiraklOfferWrite) => MiraklOfferWrite
  ): number => {
    let count = 0;
    for (const write of writes) {
      const index = rows.findIndex(
        (row) => row.id === write.id && row.version === write.version && row.status === 'pending'
      );
      if (index !== -1) {
        rows[index] = apply(rows[index]);
        count++;
      }
    }
    return count;
  };
  return {
    rows,
    recordPending: (
      _connectionId: string,
      _kind: string,
      values: ReadonlyArray<{ offerSku: string; value: string }>
    ): Promise<void> => {
      for (const value of values) {
        const index = rows.findIndex(
          (row) => row.offerSku === value.offerSku && row.status === 'pending'
        );
        if (index === -1) {
          rows.push(writeAt({ id: `id-${nextId++}`, offerSku: value.offerSku, value: value.value }));
        } else {
          const existing = rows[index];
          rows[index] = writeAt({
            id: existing.id,
            offerSku: existing.offerSku,
            value: value.value,
            version: existing.version + 1,
          });
        }
      }
      return Promise.resolve();
    },
    recordSubmitted: (): Promise<void> => Promise.resolve(),
    findLatest: (
      _connectionId: string,
      kind: string,
      offerSku: string
    ): Promise<MiraklOfferWrite | null> =>
      Promise.resolve(
        [...rows].reverse().find((row) => row.kind === kind && row.offerSku === offerSku) ?? null
      ),
    findPending: (_connectionId: string, kind: string): Promise<MiraklOfferWrite[]> =>
      Promise.resolve(rows.filter((row) => row.kind === kind && row.status === 'pending')),
    markSubmitted: (writes: readonly MiraklOfferWrite[], importId: string): Promise<number> =>
      Promise.resolve(
        cas(writes, (row) => writeAt({ id: row.id, offerSku: row.offerSku, value: row.value, status: 'submitted', importId, version: row.version }))
      ),
    failPending: (writes: readonly MiraklOfferWrite[], reason: string): Promise<number> =>
      Promise.resolve(
        cas(writes, (row) => writeAt({ id: row.id, offerSku: row.offerSku, value: row.value, status: 'failed', error: reason, version: row.version }))
      ),
    findSubmitted: (): Promise<MiraklOfferWrite[]> => Promise.resolve([]),
    settleWrites: (): Promise<string[]> => Promise.resolve([]),
    latestImportAt: (): Promise<Date | null> => Promise.resolve(null),
    findSubmittedImports: (): Promise<Array<{ importId: string; kind: MiraklOfferWriteKind }>> =>
      Promise.resolve([]),
    settleImport: (): Promise<number> => Promise.resolve(0),
    failImport: (): Promise<number> => Promise.resolve(0),
    deleteSettledBefore: (): Promise<number> => Promise.resolve(0),
  } as unknown as ReconcileQueue;
}

function setupReconcile(
  options: { quantity?: number; lock?: SyncLockPort } = {}
): {
  adapter: MiraklInventoryMasterAdapter;
  http: ReturnType<typeof fakeOffers>;
  queue: ReconcileQueue;
} {
  const http = fakeOffers([{ shop_sku: 'A', quantity: options.quantity ?? 10 }]);
  const { identity } = fakeIdentity();
  const queue = reconcileQueue();
  const adapter = new MiraklInventoryMasterAdapter({
    connectionId: CONNECTION_ID,
    brand: 'Empik',
    httpClient: http.client,
    importTracker: {} as unknown as IMiraklImportTracker,
    writes: queue,
    reader: new MiraklOfferReader(http.client),
    identity,
    lock: options.lock,
    now: (): Date => NOW,
    sleep: () => Promise.resolve(),
  });
  return { adapter, http, queue };
}

/** Drains the microtask queue so an in-flight `await` chain can make progress. */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    await Promise.resolve();
  }
}

describe('MiraklInventoryMasterAdapter.reconcilePendingQuantityAcks (#4284 review)', () => {
  it('should freeze a delta-bearing line to its resolved absolute quantity before sending it', async () => {
    const { adapter, http, queue } = setupReconcile({ quantity: 10 });
    queue.rows.push(writeAt({ value: encodeMiraklStockQueueValue(9, -1) }));

    const result = await adapter.reconcilePendingQuantityAcks(50);

    expect(http.postFile).toHaveBeenCalledWith(
      '/api/offers/stock/imports',
      expect.objectContaining({ content: 'offer-sku;quantity\nA;9\n' })
    );
    expect(queue.rows).toMatchObject([{ status: 'submitted', value: '9' }]);
    expect(result).toEqual({ reconciled: 0, stillPending: 1 });
  });

  it('should resend the exact frozen quantity on a no-import-id answer, never re-adding the delta', async () => {
    const { adapter, http, queue } = setupReconcile({ quantity: 10 });
    queue.rows.push(writeAt({ value: encodeMiraklStockQueueValue(9, -1) }));
    http.postFile.mockResolvedValueOnce({ status: 201, data: {} });

    await adapter.reconcilePendingQuantityAcks(50);

    expect(queue.rows).toMatchObject([{ status: 'pending', value: '9' }]);

    // Mirakl silently applied the "9" file in the meantime (the documented
    // async window): OF21 now reports 9. Re-adding the original -1 delta to
    // this fresh read would wrongly land on 8.
    Object.assign(http.offers[0], { quantity: 9 });

    await adapter.reconcilePendingQuantityAcks(50);

    expect(http.get).toHaveBeenCalledTimes(1); // frozen: resolved from the queue alone, no second read
    expect(queue.rows).toMatchObject([{ status: 'submitted', value: '9' }]);
  });

  it('should hold the per-offer lock until the file is sent and the line settled', async () => {
    const acquire = jest.fn().mockResolvedValue('token-1');
    const release = jest.fn().mockResolvedValue(true);
    const lock = { acquire, release, extend: jest.fn() } as unknown as SyncLockPort;
    const { adapter, http, queue } = setupReconcile({ quantity: 10, lock });
    queue.rows.push(writeAt({ value: encodeMiraklStockQueueValue(9, -1) }));
    let resolvePostFile!: (value: { status: number; data: { import_id: string } }) => void;
    http.postFile.mockImplementationOnce(
      () => new Promise((resolve) => { resolvePostFile = resolve; })
    );

    const reconcilePromise = adapter.reconcilePendingQuantityAcks(50);
    await flushMicrotasks();

    expect(acquire).toHaveBeenCalledWith(`mirakl:master-stock:${CONNECTION_ID}:A`, 120_000);
    expect(release).not.toHaveBeenCalled();
    // The line is already frozen, under the still-held lock.
    expect(queue.rows[0]).toMatchObject({ status: 'pending', value: '9' });

    resolvePostFile({ status: 201, data: { import_id: 'imp-1' } });
    await reconcilePromise;

    expect(release).toHaveBeenCalledWith(`mirakl:master-stock:${CONNECTION_ID}:A`, 'token-1');
    expect(queue.rows[0]).toMatchObject({ status: 'submitted', value: '9' });
  });

  it('should skip a line whose lock is held by a running adjustment, leaving it unchanged', async () => {
    const lock = {
      acquire: jest.fn().mockResolvedValue(null),
      release: jest.fn(),
      extend: jest.fn(),
    } as unknown as SyncLockPort;
    const { adapter, http, queue } = setupReconcile({ quantity: 10, lock });
    queue.rows.push(writeAt({ value: encodeMiraklStockQueueValue(9, -1) }));

    const result = await adapter.reconcilePendingQuantityAcks(50);

    expect(http.postFile).not.toHaveBeenCalled();
    expect(queue.rows).toMatchObject([
      { status: 'pending', value: encodeMiraklStockQueueValue(9, -1) },
    ]);
    expect(result).toEqual({ reconciled: 0, stillPending: 1 });
  });

  it('should report a lock that cannot be taken as a line to retry, not an error', async () => {
    const lock = {
      acquire: jest.fn().mockRejectedValue(new Error('redis down')),
      release: jest.fn(),
      extend: jest.fn(),
    } as unknown as SyncLockPort;
    const { adapter, http, queue } = setupReconcile({ quantity: 10, lock });
    queue.rows.push(writeAt({ value: encodeMiraklStockQueueValue(9, -1) }));

    await expect(adapter.reconcilePendingQuantityAcks(50)).resolves.toEqual({
      reconciled: 0,
      stillPending: 1,
    });
    expect(http.postFile).not.toHaveBeenCalled();
    expect(queue.rows).toMatchObject([
      { status: 'pending', value: encodeMiraklStockQueueValue(9, -1) },
    ]);
  });
});
