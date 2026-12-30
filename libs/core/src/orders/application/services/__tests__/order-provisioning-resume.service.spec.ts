/**
 * Order Provisioning Resume Service — unit tests (#2341)
 *
 * The load-bearing assertion here is the LAST one: the service never throws for
 * a modelled condition. That is the contract the controller's "the release is
 * the fact" behaviour depends on, and the interface docblock states it.
 *
 * @module libs/core/src/orders/application/services/__tests__
 */
import type { IOrderSyncService } from '../../interfaces/order-sync.service.interface';
import { OrderProvisioningResumeService } from '../order-provisioning-resume.service';
import type { OrderRecordRepositoryPort } from '../../../domain/ports/order-record-repository.port';
import type { OrderRecord } from '../../../domain/entities/order-record.entity';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import type { IOrderRecordService } from '../../interfaces/order-record.service.interface';

const ORDER_ID = 'ol_order_aaa';
const SOURCE_CONNECTION = 'conn-source';

describe('OrderProvisioningResumeService (#2341)', () => {
  let service: OrderProvisioningResumeService;
  let orderRecordRepository: jest.Mocked<OrderRecordRepositoryPort>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let jobEnqueue: jest.Mocked<JobEnqueuePort>;
  let orderRecordService: jest.Mocked<IOrderRecordService>;

  // Only the three fields `resume` reads; the rest of `OrderRecord` is
  // irrelevant to this service and stubbing it whole would obscure that.
  const orderRecord = {
    internalOrderId: ORDER_ID,
    sourceConnectionId: SOURCE_CONNECTION,
    sourceEventId: 'evt-1',
    // The rows a hold withheld — the ones a failed re-enqueue strands.
    syncStatus: [
      {
        destinationConnectionId: 'dest-1',
        status: 'pending',
        error: 'Withheld: order is on hold (fraud-review)',
      },
      { destinationConnectionId: 'dest-2', status: 'synced', externalOrderId: '77' },
    ],
  } as unknown as OrderRecord;

  let orderSync: jest.Mocked<IOrderSyncService>;

  beforeEach(() => {
    orderRecordRepository = {
      findById: jest.fn().mockResolvedValue(orderRecord),
    } as unknown as jest.Mocked<OrderRecordRepositoryPort>;

    identifierMapping = {
      getExternalIds: jest
        .fn()
        .mockResolvedValue([
          { externalId: 'EXT-1', connectionId: SOURCE_CONNECTION },
        ]),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    jobEnqueue = {
      enqueueJob: jest.fn().mockResolvedValue({ jobId: 'job-1' }),
    } as unknown as jest.Mocked<JobEnqueuePort>;

    orderRecordService = {
      updateSyncStatus: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<IOrderRecordService>;

    orderSync = { syncOrder: jest.fn(), wouldOrdersWait: jest.fn().mockResolvedValue(false) };

    service = new OrderProvisioningResumeService(
      orderRecordRepository,
      identifierMapping,
      jobEnqueue,
      orderRecordService,
      orderSync
    );
  });

  it('should drive waiting orders only of accounts that no longer wait, and not on every tick', async () => {
    Object.assign(orderRecordRepository, {
      listConnectionsAwaitingShop: jest.fn().mockResolvedValue(['off', 'ready']),
      findAwaitingShop: jest
        .fn()
        .mockResolvedValue([{ internalOrderId: ORDER_ID, createdAt: new Date() }]),
    });
    orderSync.wouldOrdersWait.mockImplementation((id) => Promise.resolve(id === 'off'));

    await service.resumeOrdersAwaitingShop();
    await service.resumeOrdersAwaitingShop();

    expect(orderRecordRepository.findAwaitingShop).toHaveBeenCalledTimes(2);
    expect(orderRecordRepository.findAwaitingShop).toHaveBeenCalledWith('ready', expect.anything());
    const keys = jobEnqueue.enqueueJob.mock.calls.map(([request]) => request.idempotencyKey);
    expect(keys[0]).toContain(`awaiting-shop:${new Date().toISOString().slice(0, 10)}`);
    expect(keys[1]).toBe(keys[0]);
  });

  it('should enqueue the source-side sync when the order resolves to a source mapping', async () => {
    const result = await service.resume(ORDER_ID);

    expect(result).toEqual({
      status: 'enqueued',
      jobId: 'job-1',
      jobType: 'marketplace.order.sync',
    });
    expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: 'marketplace.order.sync',
        connectionId: SOURCE_CONNECTION,
        payload: expect.objectContaining({ externalOrderId: 'EXT-1' }),
      })
    );
  });

  it('should use a hold-release-namespaced idempotency key so it never dedups against a retry wave', async () => {
    await service.resume(ORDER_ID);

    const [request] = jobEnqueue.enqueueJob.mock.calls[0];
    expect(request.idempotencyKey).toContain(':hold-release:');
    expect(request.idempotencyKey).not.toContain(':retry:');
  });

  it('should skip with order-not-found when the order record does not exist', async () => {
    orderRecordRepository.findById.mockResolvedValue(null);

    const result = await service.resume(ORDER_ID);

    expect(result).toEqual({ status: 'skipped', reason: 'order-not-found' });
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('should skip with missing-source-external-id when no mapping matches the source connection', async () => {
    identifierMapping.getExternalIds.mockResolvedValue([
      { externalId: 'EXT-OTHER', connectionId: 'a-different-connection' },
    ] as never);

    const result = await service.resume(ORDER_ID);

    expect(result).toEqual({
      status: 'skipped',
      reason: 'missing-source-external-id',
    });
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('should report a failure code and never the caught message when the enqueue throws', async () => {
    jobEnqueue.enqueueJob.mockRejectedValue(
      new Error('connect ECONNREFUSED redis://user:hunter2@10.0.0.5:6379')
    );

    const result = await service.resume(ORDER_ID);

    expect(result).toEqual({ status: 'failed', reason: 'enqueue-failed' });
    // The whole point of the code: nothing the provider wrote reaches the caller.
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(JSON.stringify(result)).not.toContain('ECONNREFUSED');
  });

  // #2588 review I-2. A failed re-enqueue used to leave every withheld row at
  // `pending` — indistinguishable from healthy in-flight on `/orders`, and NOT
  // retryable (`OrderDestinationRetryService` refuses anything but `failed`),
  // so the remedy the API documents did not exist and the order never shipped.
  describe('stranding a failed resume (#2588 I-2)', () => {
    beforeEach(() => {
      jobEnqueue.enqueueJob.mockRejectedValue(new Error('redis down'));
    });

    it('marks the withheld destination failed, so the documented retry can reach it', async () => {
      await service.resume(ORDER_ID);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        ORDER_ID,
        'dest-1',
        expect.objectContaining({
          destinationConnectionId: 'dest-1',
          status: 'failed',
        })
      );
    });

    it('never touches a destination that is already provisioned', async () => {
      await service.resume(ORDER_ID);

      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalledWith(
        ORDER_ID,
        'dest-2',
        expect.anything()
      );
    });

    it('states the cause in the error the operator is shown, and leaks no provider text', async () => {
      jobEnqueue.enqueueJob.mockRejectedValue(
        new Error('connect ECONNREFUSED redis://user:hunter2@10.0.0.5:6379')
      );

      await service.resume(ORDER_ID);

      const [, , status] = orderRecordService.updateSyncStatus.mock.calls[0];
      expect(status.error).toContain('hold was released');
      expect(status.error).not.toContain('hunter2');
      expect(status.error).not.toContain('ECONNREFUSED');
    });

    it('still reports failed/enqueue-failed even when the strand-marking write itself throws', async () => {
      orderRecordService.updateSyncStatus.mockRejectedValue(new Error('db down'));

      await expect(service.resume(ORDER_ID)).resolves.toEqual({
        status: 'failed',
        reason: 'enqueue-failed',
      });
    });

    // #2588 tech-review. The strand write must not become the I-1 defect on a
    // sibling path: `resume`'s record is read BEFORE the enqueue attempt, and a
    // poll-driven ingestion can provision a destination in that window. Writing
    // `failed` from the stale snapshot would drop the synced row and take the
    // shop's own order number with it.
    it('re-reads before stranding, so a destination that reached synced in the window keeps its order number', async () => {
      orderRecordRepository.findById
        // The pre-enqueue snapshot `resume` itself reads: still withheld.
        .mockResolvedValueOnce(orderRecord)
        // The re-read inside the strand pass: a poll got there first.
        .mockResolvedValueOnce({
          internalOrderId: ORDER_ID,
          sourceConnectionId: SOURCE_CONNECTION,
          sourceEventId: 'evt-1',
          syncStatus: [
            {
              destinationConnectionId: 'dest-1',
              status: 'synced',
              externalOrderId: '12345',
              externalOrderNumber: 'PS-9981',
            },
          ],
        } as unknown as OrderRecord);

      const result = await service.resume(ORDER_ID);

      expect(result).toEqual({ status: 'failed', reason: 'enqueue-failed' });
      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });

    it('still reports failed/enqueue-failed when the strand re-read itself throws', async () => {
      orderRecordRepository.findById
        .mockResolvedValueOnce(orderRecord)
        .mockRejectedValueOnce(new Error('db down'));

      await expect(service.resume(ORDER_ID)).resolves.toEqual({
        status: 'failed',
        reason: 'enqueue-failed',
      });
      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });

    it('does not mark anything when the enqueue SUCCEEDS', async () => {
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'job-1', isExisting: false });

      await service.resume(ORDER_ID);

      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });
  });

  it('should never throw for any modelled condition', async () => {
    orderRecordRepository.findById.mockRejectedValueOnce(
      new Error('should not be reachable')
    );
    // A repository throw is NOT modelled and is allowed to propagate; every
    // modelled arm below must resolve rather than reject.
    await expect(service.resume(ORDER_ID)).rejects.toThrow();

    orderRecordRepository.findById.mockResolvedValue(null);
    await expect(service.resume(ORDER_ID)).resolves.toMatchObject({
      status: 'skipped',
    });

    orderRecordRepository.findById.mockResolvedValue(orderRecord);
    jobEnqueue.enqueueJob.mockRejectedValue(new Error('boom'));
    await expect(service.resume(ORDER_ID)).resolves.toMatchObject({
      status: 'failed',
    });
  });

  describe('resumeMultipackHeldOrders (#3624)', () => {
    const held = (id: string, reason: string | null): OrderRecord =>
      ({
        internalOrderId: id,
        sourceConnectionId: SOURCE_CONNECTION,
        sourceEventId: `evt-${id}`,
        mappingFailureReason: reason,
        syncStatus: [],
      }) as unknown as OrderRecord;

    const SCOPE = { variantId: 'v-set' };
    const repoWith = (find: jest.Mock): void => {
      (orderRecordRepository as unknown as { findHeldByReasonCode: jest.Mock }).findHeldByReasonCode = find;
    };

    it('should re-drive the orders the SQL read selected, scoped to the variant offers and the reason code', async () => {
      const multipack = held(
        'ol_order_m',
        'multipack without a bundle [multipack-without-bundle]: line sells 3 units'
      );
      const find = jest.fn().mockResolvedValue([multipack]);
      repoWith(find);
      orderRecordRepository.findById.mockResolvedValue(multipack);

      const result = await service.resumeMultipackHeldOrders({ ...SCOPE, packQuantity: 3 });

      expect(result).toEqual({ held: 1, enqueued: 1, notResumed: 0, truncated: false, scanFailed: false });
      expect(find).toHaveBeenCalledWith(
        {
          reasonCode: 'multipack-without-bundle',
          offerRefs: [{ connectionId: SOURCE_CONNECTION, externalId: 'EXT-1' }],
          packQuantity: 3,
        },
        { afterId: null, limit: 100 }
      );
    });

    it('should page by keyset so re-driven orders cannot make the scan skip rows (#3520)', async () => {
      const page1 = Array.from({ length: 100 }, (_, i) => held(`ol_order_${String(1000 + i)}`, 'x'));
      const page2 = [held('ol_order_2000', 'x')];
      const find: jest.Mock<Promise<OrderRecord[]>, [unknown, { afterId: string | null; limit: number }]> = jest
        .fn()
        .mockResolvedValueOnce(page1)
        .mockResolvedValueOnce(page2);
      repoWith(find);
      orderRecordRepository.findById.mockResolvedValue(null);

      const result = await service.resumeMultipackHeldOrders(SCOPE);

      expect(result.held).toBe(101);
      expect(find.mock.calls[1][1]).toEqual({ afterId: 'ol_order_1099', limit: 100 });
      expect(result.truncated).toBe(false);
    });

    it('should report truncation when the page budget is exhausted instead of returning a short result silently (#3520)', async () => {
      const full = Array.from({ length: 100 }, (_, i) => held(`ol_order_${String(i)}`, 'x'));
      repoWith(jest.fn().mockResolvedValue(full));
      orderRecordRepository.findById.mockResolvedValue(null);

      const result = await service.resumeMultipackHeldOrders(SCOPE);

      expect(result.truncated).toBe(true);
      expect(result.held).toBe(5000);
    });

    it('should report a scan failure as a result and never throw', async () => {
      repoWith(jest.fn().mockRejectedValue(new Error('db down')));
      await expect(service.resumeMultipackHeldOrders(SCOPE)).resolves.toEqual({
        held: 0,
        enqueued: 0,
        notResumed: 0,
        truncated: false,
        scanFailed: true,
      });
    });
  });

  describe('resumeOrdersOfLinkedOffers (#4726)', () => {
    const waiting = (id: string, ...rawOfferIds: string[]): OrderRecord =>
      ({ internalOrderId: id, rawOfferIds }) as unknown as OrderRecord;
    const resumeFor = async (order: OrderRecord, ...externalOfferIds: string[]): Promise<string> => {
      const find = jest.fn().mockResolvedValue([order]);
      Object.assign(orderRecordRepository, { findHeldByReasonCode: find });
      await service.resumeOrdersOfLinkedOffers({ connectionId: SOURCE_CONNECTION, externalOfferIds });
      expect(find).toHaveBeenCalledWith(
        {
          offerRefs: externalOfferIds.map((externalId) => ({
            connectionId: SOURCE_CONNECTION,
            externalId,
          })),
        },
        { afterId: null, limit: 100 }
      );
      return jobEnqueue.enqueueJob.mock.lastCall?.[0].idempotencyKey ?? '';
    };

    it('should use the same job key on every scan, so one link starts an order once', async () => {
      const order = waiting(ORDER_ID, 'off-1', 'off-2');
      const first = await resumeFor(order, 'off-1');
      expect(first).toContain(':offer-linked:');
      expect(await resumeFor(order, 'off-1', 'off-of-another-order')).toBe(first);
    });

    it('should use a new job key when another offer of the order is linked', async () => {
      const order = waiting(ORDER_ID, 'off-1', 'off-2');
      expect(await resumeFor(order, 'off-1', 'off-2')).not.toBe(await resumeFor(order, 'off-1'));
    });

    it('should keep the job key short for an order with many offers', async () => {
      const offers = Array.from({ length: 200 }, (_, index) => `offer-with-a-long-id-${index}`);
      expect((await resumeFor(waiting(ORDER_ID, ...offers), ...offers)).length).toBeLessThan(200);
    });

    it('should report a failed search and never throw', async () => {
      Object.assign(orderRecordRepository, {
        findHeldByReasonCode: jest.fn().mockRejectedValue(new Error('db down')),
      });
      await expect(
        service.resumeOrdersOfLinkedOffers({ connectionId: SOURCE_CONNECTION, externalOfferIds: ['off-1'] })
      ).resolves.toMatchObject({ scanFailed: true });
    });
  });

  describe('resumeOrdersAwaitingOffer (#4461)', () => {
    const waiting = (id: string): OrderRecord =>
      ({
        internalOrderId: id,
        sourceConnectionId: SOURCE_CONNECTION,
        sourceEventId: `evt-${id}`,
        mappingFailureReason: 'no mapping off-1',
        syncStatus: [],
      }) as unknown as OrderRecord;

    const SCOPE = { connectionId: SOURCE_CONNECTION, externalOfferId: 'off-1' };
    const repoWith = (find: jest.Mock): void => {
      (orderRecordRepository as unknown as { findHeldByReasonCode: jest.Mock }).findHeldByReasonCode = find;
    };

    it('should read every waiting order on the offer, with no reason code in the filter', async () => {
      const find = jest.fn().mockResolvedValue([waiting('ol_order_b')]);
      repoWith(find);

      const result = await service.resumeOrdersAwaitingOffer(SCOPE);

      expect(find).toHaveBeenCalledWith(
        { offerRefs: [{ connectionId: SOURCE_CONNECTION, externalId: 'off-1' }] },
        { afterId: null, limit: 100 }
      );
      const filter = (find.mock.calls as unknown[][])[0][0] as Record<string, unknown>;
      expect(filter).not.toHaveProperty('reasonCode');
      // The offer is named directly; no variant-to-offer lookup as in the multipack release.
      expect(identifierMapping.getExternalIds).not.toHaveBeenCalledWith('Offer', expect.anything());
      expect(result).toEqual({ held: 1, enqueued: 1, notResumed: 0, truncated: false, scanFailed: false });
    });

    it('should skip the order the caller already re-drove', async () => {
      repoWith(jest.fn().mockResolvedValue([waiting('ol_order_a'), waiting('ol_order_b')]));
      const findById = orderRecordRepository.findById;

      const result = await service.resumeOrdersAwaitingOffer({ ...SCOPE, excludeOrderId: 'ol_order_a' });

      expect(result.held).toBe(1);
      expect(findById).toHaveBeenCalledTimes(1);
      expect(findById).toHaveBeenCalledWith('ol_order_b');
    });

    it('should report a scan failure as a result and never throw', async () => {
      repoWith(jest.fn().mockRejectedValue(new Error('db down')));
      await expect(service.resumeOrdersAwaitingOffer(SCOPE)).resolves.toEqual(
        expect.objectContaining({ held: 0, scanFailed: true })
      );
    });
  });
});
