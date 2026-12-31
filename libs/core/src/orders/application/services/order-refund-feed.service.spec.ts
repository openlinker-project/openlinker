/**
 * Order Refund Feed Service - unit tests (#4695)
 *
 * @module application/services
 */
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { ISyncCursorsService, SyncJobQueuePort, SyncLockPort } from '@openlinker/core/sync';

import { REFUND_OBSERVATION_ENV_VAR } from '../../domain/types/refund-observation-flag.types';
import type { SourceRefundFeedItem } from '../../domain/types/source-refund-feed.types';
import { OrderRefundFeedService } from './order-refund-feed.service';

const CONNECTION_ID = 'conn-1';
const CURSOR_KEY = 'inpost.refunds.updatedAtCursor';

const refund = (id: string, externalOrderId = 'EXT-1'): SourceRefundFeedItem => ({
  externalRefundId: id,
  externalOrderId,
  occurredAt: '2026-12-29T14:00:00.000Z',
});

describe('OrderRefundFeedService', () => {
  const before = process.env[REFUND_OBSERVATION_ENV_VAR];
  let listRefundFeed: jest.Mock;
  let integrations: { getCapabilityAdapter: jest.Mock; getAdapter: jest.Mock };
  let mapping: { getInternalId: jest.Mock };
  let cursors: { getCursor: jest.Mock; advanceCursor: jest.Mock };
  let queue: { enqueueBulk: jest.Mock };
  let lock: { acquire: jest.Mock; release: jest.Mock };
  let service: OrderRefundFeedService;

  beforeEach(() => {
    process.env[REFUND_OBSERVATION_ENV_VAR] = 'true';
    listRefundFeed = jest.fn().mockResolvedValue({ items: [refund('r-1')], nextCursor: 'after' });
    integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue({ listRefundFeed }),
      getAdapter: jest.fn().mockResolvedValue({ connection: { config: {} }, metadata: {} }),
    };
    mapping = { getInternalId: jest.fn().mockResolvedValue('ol_order_1') };
    cursors = {
      getCursor: jest.fn().mockResolvedValue('before'),
      advanceCursor: jest.fn().mockResolvedValue(undefined),
    };
    queue = { enqueueBulk: jest.fn().mockResolvedValue([]) };
    lock = {
      acquire: jest.fn().mockResolvedValue('token'),
      release: jest.fn().mockResolvedValue(undefined),
    };
    service = new OrderRefundFeedService(
      integrations as unknown as IIntegrationsService,
      mapping as unknown as IIdentifierMappingService,
      cursors as unknown as ISyncCursorsService,
      queue as unknown as SyncJobQueuePort,
      lock as unknown as SyncLockPort
    );
  });

  afterEach(() => {
    if (before === undefined) {
      delete process.env[REFUND_OBSERVATION_ENV_VAR];
    } else {
      process.env[REFUND_OBSERVATION_ENV_VAR] = before;
    }
  });

  it('should start one order sync for a refunded order and then move the position', async () => {
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toEqual({
      skipped: null,
      reported: 1,
      enqueued: 1,
      unknownOrders: 0,
    });
    expect(listRefundFeed).toHaveBeenCalledWith({ fromCursor: 'before' });
    expect(queue.enqueueBulk).toHaveBeenCalledWith([
      expect.objectContaining({
        type: 'marketplace.order.sync',
        connectionId: CONNECTION_ID,
        payload: expect.objectContaining({ externalOrderId: 'EXT-1' }) as unknown,
        options: { dedupeKey: 'marketplace:conn-1:order:refund:r-1' },
      }),
    ]);
    expect(cursors.advanceCursor).toHaveBeenCalledWith(CONNECTION_ID, CURSOR_KEY, 'after');
  });

  it('should not ask the source while the refund observation is off', async () => {
    delete process.env[REFUND_OBSERVATION_ENV_VAR];
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toMatchObject({
      skipped: 'observation-off',
    });
    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
  });

  it('should poll without the env flag when the adapter declares the read on (#4767)', async () => {
    delete process.env[REFUND_OBSERVATION_ENV_VAR];
    integrations.getAdapter.mockResolvedValue({
      connection: { config: {} },
      metadata: { refundObservationDefault: 'on' },
    });
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toMatchObject({
      skipped: null,
      enqueued: 1,
    });
  });

  it('should not ask the source when the connection turned the read off (#4767)', async () => {
    integrations.getAdapter.mockResolvedValue({
      connection: { config: { refundObservation: false } },
      metadata: { refundObservationDefault: 'on' },
    });
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toMatchObject({
      skipped: 'observation-off',
    });
    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
  });

  it('should skip a source without such a feed', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({});
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toMatchObject({
      skipped: 'unsupported',
    });
  });

  it('should skip while another poll of the connection runs', async () => {
    lock.acquire.mockResolvedValue(null);
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toMatchObject({
      skipped: 'locked',
    });
    expect(listRefundFeed).not.toHaveBeenCalled();
  });

  it('should not import an order that OpenLinker does not have', async () => {
    mapping.getInternalId.mockResolvedValue(null);
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).resolves.toMatchObject({
      enqueued: 0,
      unknownOrders: 1,
    });
    expect(queue.enqueueBulk).not.toHaveBeenCalled();
    expect(cursors.advanceCursor).toHaveBeenCalled();
  });

  it('should keep the position when an order sync was not enqueued', async () => {
    queue.enqueueBulk.mockRejectedValue(new Error('redis is down'));
    await expect(service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY)).rejects.toThrow('redis');
    expect(cursors.advanceCursor).not.toHaveBeenCalled();
    expect(lock.release).toHaveBeenCalled();
  });

  it.each([null, 'before', ' '])('should not write the position %p', async (nextCursor) => {
    listRefundFeed.mockResolvedValue({ items: [], nextCursor });
    await service.pollSourceRefunds(CONNECTION_ID, CURSOR_KEY);
    expect(cursors.advanceCursor).not.toHaveBeenCalled();
  });
});
