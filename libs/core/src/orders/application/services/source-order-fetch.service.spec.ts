/**
 * Source Order Fetch Service tests (#4458)
 *
 * @module libs/core/src/orders/application/services
 */
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { ISyncJobsService, JobEnqueuePort } from '@openlinker/core/sync';
import { SourceOrderFetchService } from './source-order-fetch.service';
import { SourceOrderNotFoundException } from '../../domain/exceptions/source-order-not-found.exception';
import { SourceOrderLookupFailedException } from '../../domain/exceptions/source-order-lookup-failed.exception';
import { SourceOrderSyncInProgressException } from '../../domain/exceptions/source-order-sync-in-progress.exception';
import type { IncomingOrder } from '../../domain/types/incoming-order.types';

const CONNECTION = 'conn-1';
const ORDER_ID = '3e895572-9297-4d80-b151-353deb95bff6';
const PAYMENT_ID = 'a71c0f2e-5b4d-4e19-9c3a-2f6d81b0e954';

function incomingOrder(overrides: Partial<IncomingOrder> = {}): IncomingOrder {
  return {
    externalOrderId: ORDER_ID,
    status: 'processing',
    paymentStatus: 'paid',
    placedAt: '2026-12-08T13:32:00.000Z',
    items: [
      { id: 'l1', productRef: { type: 'offer', externalId: 'o-1' }, quantity: 2, price: 39, name: 'Kubek' },
      { id: 'l2', productRef: { type: 'offer', externalId: 'o-2' }, quantity: 1, price: 59, unitPriceGross: 59, imageUrl: 'https://img/2' },
    ],
    totals: { subtotal: 137, tax: 0, shipping: 12, total: 149, currency: 'PLN' },
    shippingAddress: { firstName: 'Jan', lastName: 'Kowalski', address1: 'Ul. 1', city: 'Wrocław', postalCode: '50-001', country: 'PL' },
    shipping: { methodId: 'm-1', methodName: 'Allegro Paczkomaty InPost' },
    createdAt: '2026-12-08T13:32:00.000Z',
    updatedAt: '2026-12-08T13:32:00.000Z',
    ...overrides,
  };
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- test harness; the inferred tuple of jest mocks is the point
function setup(adapterExtras: Record<string, unknown> = {}) {
  const adapter = {
    listOrderFeed: jest.fn(),
    getOrder: jest.fn().mockResolvedValue(incomingOrder()),
    ...adapterExtras,
  };
  const integrations = {
    getCapabilityAdapter: jest.fn().mockResolvedValue(adapter),
  } as unknown as jest.Mocked<IIntegrationsService>;
  const identifierMapping = {
    getInternalId: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<IIdentifierMappingService>;
  const syncJobs = {
    findActiveJobByPayloadValue: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<ISyncJobsService>;
  const jobEnqueue = {
    enqueueJob: jest.fn().mockResolvedValue({ jobId: 'stream-1', isExisting: false }),
  } as unknown as jest.Mocked<JobEnqueuePort>;
  const service = new SourceOrderFetchService(integrations, identifierMapping, syncJobs, jobEnqueue);
  return { service, adapter, identifierMapping, syncJobs, jobEnqueue };
}

describe('SourceOrderFetchService', () => {
  describe('preview', () => {
    it('should project the source order when the reference is the order id', async () => {
      const { service } = setup();

      const preview = await service.preview(CONNECTION, `  ${ORDER_ID} `);

      expect(preview).toEqual({
        connectionId: CONNECTION,
        reference: ORDER_ID,
        externalOrderId: ORDER_ID,
        resolvedFrom: 'order-id',
        orderNumber: null,
        status: 'processing',
        paymentStatus: 'paid',
        placedAt: '2026-12-08T13:32:00.000Z',
        buyerName: 'Jan Kowalski',
        deliveryMethod: 'Allegro Paczkomaty InPost',
        lines: [
          { name: 'Kubek', quantity: 2, unitPrice: 39, imageUrl: null },
          { name: 'o-2', quantity: 1, unitPrice: 59, imageUrl: 'https://img/2' },
        ],
        total: 149,
        currency: 'PLN',
        internalOrderId: null,
        activeJobId: null,
      });
    });

    it('should report the existing internal order and the active job when present', async () => {
      const { service, identifierMapping, syncJobs } = setup();
      identifierMapping.getInternalId.mockResolvedValue('ol_order_1');
      syncJobs.findActiveJobByPayloadValue.mockResolvedValue({ id: 'job-9' } as Awaited<ReturnType<ISyncJobsService['findActiveJobByPayloadValue']>>);

      const preview = await service.preview(CONNECTION, ORDER_ID);

      expect(preview.internalOrderId).toBe('ol_order_1');
      expect(preview.activeJobId).toBe('job-9');
      expect(syncJobs.findActiveJobByPayloadValue).toHaveBeenCalledWith(
        CONNECTION,
        'marketplace.order.sync',
        'externalOrderId',
        ORDER_ID
      );
    });

    it('should resolve a payment reference through the source resolver', async () => {
      const resolveExternalOrderId = jest.fn().mockResolvedValue(ORDER_ID);
      const { service, adapter } = setup({ resolveExternalOrderId });

      const preview = await service.preview(CONNECTION, PAYMENT_ID);

      expect(resolveExternalOrderId).toHaveBeenCalledWith(PAYMENT_ID);
      expect(adapter.getOrder).toHaveBeenCalledWith({ externalOrderId: ORDER_ID });
      expect(preview.resolvedFrom).toBe('payment-reference');
      expect(preview.reference).toBe(PAYMENT_ID);
    });

    it('should throw not-found when the resolver knows no order', async () => {
      const { service, adapter } = setup({ resolveExternalOrderId: jest.fn().mockResolvedValue(null) });

      await expect(service.preview(CONNECTION, PAYMENT_ID)).rejects.toBeInstanceOf(
        SourceOrderNotFoundException
      );
      expect(adapter.getOrder).not.toHaveBeenCalled();
    });

    it('should throw lookup-failed, not not-found, when the resolver cannot reach the source', async () => {
      const { service } = setup({ resolveExternalOrderId: jest.fn().mockRejectedValue(new Error('503')) });

      await expect(service.preview(CONNECTION, PAYMENT_ID)).rejects.toBeInstanceOf(
        SourceOrderLookupFailedException
      );
    });

    it('should throw lookup-failed when a source without a resolver fails to load the order', async () => {
      const { service, adapter } = setup();
      adapter.getOrder.mockRejectedValue(new Error('404 Not Found'));

      await expect(service.preview(CONNECTION, ORDER_ID)).rejects.toBeInstanceOf(
        SourceOrderLookupFailedException
      );
    });
  });

  describe('requestSync', () => {
    describe('idempotency key', () => {
      let now: jest.SpyInstance<number, []>;

      beforeEach(() => {
        now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T13:32:10.000Z'));
      });

      afterEach(() => {
        now.mockRestore();
      });

      it('should reuse one manual key when the same order is fetched twice within a minute', async () => {
        const { service, jobEnqueue } = setup();

        const first = await service.requestSync(CONNECTION, ORDER_ID);
        now.mockReturnValue(Date.parse('2026-12-08T13:32:50.000Z'));
        const second = await service.requestSync(CONNECTION, ` ${ORDER_ID} `);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith({
          jobType: 'marketplace.order.sync',
          connectionId: CONNECTION,
          payload: { schemaVersion: 1, externalOrderId: ORDER_ID },
          idempotencyKey: first.idempotencyKey,
        });
        expect(first.idempotencyKey).toMatch(new RegExp(`^manual:${CONNECTION}:order:${ORDER_ID}:\\d+$`));
        expect(second.idempotencyKey).toBe(first.idempotencyKey);
        expect(first).toMatchObject({ jobId: 'stream-1', externalOrderId: ORDER_ID, internalOrderId: null });
        expect(first.alreadyQueued).toBe(false);
      });

      it('should report that nothing new was queued when the minute key already exists (#4541 review)', async () => {
        const { service, jobEnqueue } = setup();
        jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'stream-1', isExisting: true });

        await expect(service.requestSync(CONNECTION, ORDER_ID)).resolves.toMatchObject({
          alreadyQueued: true,
        });
      });

      it('should use a new manual key once the minute has passed, so a later fetch is not swallowed', async () => {
        const { service } = setup();

        const first = await service.requestSync(CONNECTION, ORDER_ID);
        now.mockReturnValue(Date.parse('2026-12-08T13:33:10.000Z'));
        const second = await service.requestSync(CONNECTION, ORDER_ID);

        expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
      });
    });

    it('should report the existing internal order so the caller can say it will be updated', async () => {
      const { service, identifierMapping } = setup();
      identifierMapping.getInternalId.mockResolvedValue('ol_order_1');

      const result = await service.requestSync(CONNECTION, ORDER_ID);

      expect(result.internalOrderId).toBe('ol_order_1');
    });

    it('should refuse when a fetch of the order is already queued or running', async () => {
      const { service, syncJobs, jobEnqueue } = setup();
      syncJobs.findActiveJobByPayloadValue.mockResolvedValue({ id: 'job-9' } as Awaited<ReturnType<ISyncJobsService['findActiveJobByPayloadValue']>>);

      await expect(service.requestSync(CONNECTION, ORDER_ID)).rejects.toBeInstanceOf(
        SourceOrderSyncInProgressException
      );
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should enqueue the resolved order id when a payment reference was pasted', async () => {
      const { service, jobEnqueue } = setup({ resolveExternalOrderId: jest.fn().mockResolvedValue(ORDER_ID) });

      const result = await service.requestSync(CONNECTION, PAYMENT_ID);

      expect(result.resolvedFrom).toBe('payment-reference');
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ payload: { schemaVersion: 1, externalOrderId: ORDER_ID } })
      );
    });
  });
});
