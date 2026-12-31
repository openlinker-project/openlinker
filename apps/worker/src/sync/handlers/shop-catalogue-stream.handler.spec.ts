import { SyncJobExecutionError, type SyncJob } from '@openlinker/core/sync';

import {
  CATALOGUE_STREAM_CURSOR_KEY,
  ShopCatalogueStreamHandler,
  formatCatalogueStreamCursor,
  parseCatalogueStreamCursor,
} from './shop-catalogue-stream.handler';

const job = { id: 'j1', jobType: 'shop.catalogue.stream', connectionId: 'shop-1', payload: { schemaVersion: 1 } } as unknown as SyncJob;

describe('ShopCatalogueStreamHandler', () => {
  const stream = { run: jest.fn() };
  const cursors = { getCursor: jest.fn(), advanceCursor: jest.fn() };
  const syncLock = { acquire: jest.fn(), release: jest.fn() };
  const handler = new ShopCatalogueStreamHandler(
    stream as never,
    cursors as never,
    syncLock as never,
    { get: jest.fn() } as never
  );
  const ran = (nextCursor: { productId: string; variantId: string } | null): unknown => ({
    outcome: 'ran', scanned: 1, published: 1, adopted: 0, nextCursor,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    syncLock.acquire.mockResolvedValue('token');
    cursors.getCursor.mockResolvedValue('p1|v1');
  });

  it('should resume after the stored variant and store where the run stopped', async () => {
    stream.run.mockResolvedValue(ran({ productId: 'p2', variantId: 'v2' }));

    expect(await handler.execute(job)).toEqual({ outcome: 'ok' });

    expect(stream.run).toHaveBeenCalledWith(
      'shop-1',
      expect.objectContaining({ cursor: { productId: 'p1', variantId: 'v1' }, budget: 100 })
    );
    expect(cursors.advanceCursor).toHaveBeenCalledWith('shop-1', CATALOGUE_STREAM_CURSOR_KEY, 'p2|v2');
  });

  it('should start the catalogue again after a finished pass', async () => {
    stream.run.mockResolvedValue(ran(null));
    await handler.execute(job);
    expect(cursors.advanceCursor).toHaveBeenCalledWith('shop-1', CATALOGUE_STREAM_CURSOR_KEY, '');
  });

  it('should keep the position and fail the job when the run fails, and release the lock', async () => {
    stream.run.mockRejectedValue(new Error('queue down'));

    await expect(handler.execute(job)).rejects.toThrow(SyncJobExecutionError);

    expect(cursors.advanceCursor).not.toHaveBeenCalled();
    expect(syncLock.release).toHaveBeenCalled();
  });

  it('should write no position for a shop with the stream off', async () => {
    stream.run.mockResolvedValue({ outcome: 'off', scanned: 0, published: 0, adopted: 0, nextCursor: null });
    await handler.execute(job);
    expect(cursors.advanceCursor).not.toHaveBeenCalled();
  });

  it('should skip while another run of the same shop is in progress', async () => {
    syncLock.acquire.mockResolvedValue(null);
    await handler.execute(job);
    expect(stream.run).not.toHaveBeenCalled();
  });

  it('should read an empty or broken position as the beginning', () => {
    for (const stored of [null, '', 'p1', 'p1|', '|v1', 'a|b|c']) {
      expect(parseCatalogueStreamCursor(stored)).toBeNull();
    }
    const cursor = { productId: 'p1', variantId: 'v1' };
    expect(parseCatalogueStreamCursor(formatCatalogueStreamCursor(cursor))).toEqual(cursor);
  });
});
