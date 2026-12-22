/**
 * Source Orders Controller tests (#4458)
 *
 * @module apps/api/src/orders/http
 */
import { BadRequestException, ConflictException, NotFoundException, type HttpException } from '@nestjs/common';
import {
  SourceOrderLookupFailedException,
  SourceOrderNotFoundException,
  SourceOrderSyncInProgressException,
  type ISourceOrderFetchService,
  type SourceOrderPreview,
} from '@openlinker/core/orders';
import { SourceOrdersController } from './source-orders.controller';

const CONNECTION = '0aa1c2e0-1234-4abc-8def-0123456789ab';
const ORDER_ID = '3e895572-9297-4d80-b151-353deb95bff6';

const PREVIEW: SourceOrderPreview = {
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
  lines: [{ name: 'Kubek', quantity: 2, unitPrice: 39, imageUrl: null }],
  total: 149,
  currency: 'PLN',
  internalOrderId: null,
  activeJobId: null,
};

function setup(): {
  service: jest.Mocked<ISourceOrderFetchService>;
  controller: SourceOrdersController;
} {
  const service: jest.Mocked<ISourceOrderFetchService> = {
    preview: jest.fn().mockResolvedValue(PREVIEW),
    requestSync: jest.fn().mockResolvedValue({
      externalOrderId: ORDER_ID,
      resolvedFrom: 'order-id',
      jobId: 'stream-1',
      idempotencyKey: `manual:${CONNECTION}:order:${ORDER_ID}:x`,
      internalOrderId: null,
      alreadyQueued: false,
    }),
  };
  return { service, controller: new SourceOrdersController(service) };
}

function codeOf(error: unknown): string | undefined {
  const body = (error as HttpException).getResponse() as { code?: string };
  return body.code;
}

describe('SourceOrdersController', () => {
  it('should return the preview for the pasted reference', async () => {
    const { service, controller } = setup();

    await expect(controller.preview(CONNECTION, { reference: ORDER_ID })).resolves.toEqual(PREVIEW);
    expect(service.preview).toHaveBeenCalledWith(CONNECTION, ORDER_ID);
  });

  it('should answer 404 SOURCE_ORDER_NOT_FOUND when the source knows no such order', async () => {
    const { service, controller } = setup();
    service.preview.mockRejectedValue(new SourceOrderNotFoundException(CONNECTION, ORDER_ID));

    const error = await controller.preview(CONNECTION, { reference: ORDER_ID }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(codeOf(error)).toBe('SOURCE_ORDER_NOT_FOUND');
  });

  it('should answer 502 SOURCE_ORDER_LOOKUP_FAILED, not 404, when the source cannot be asked', async () => {
    const { service, controller } = setup();
    service.preview.mockRejectedValue(new SourceOrderLookupFailedException(CONNECTION, ORDER_ID, 'timeout'));

    const error = await controller.preview(CONNECTION, { reference: ORDER_ID }).catch((e: unknown) => e);

    expect((error as HttpException).getStatus()).toBe(502);
    expect(codeOf(error)).toBe('SOURCE_ORDER_LOOKUP_FAILED');
  });

  it('should queue the fetch and return the job reference', async () => {
    const { service, controller } = setup();

    const result = await controller.sync(CONNECTION, { reference: ORDER_ID });

    expect(service.requestSync).toHaveBeenCalledWith(CONNECTION, ORDER_ID);
    expect(result.jobId).toBe('stream-1');
  });

  it('should answer 409 SOURCE_ORDER_SYNC_IN_PROGRESS while a fetch is queued', async () => {
    const { service, controller } = setup();
    service.requestSync.mockRejectedValue(new SourceOrderSyncInProgressException(CONNECTION, ORDER_ID, 'job-9'));

    const error = await controller.sync(CONNECTION, { reference: ORDER_ID }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(codeOf(error)).toBe('SOURCE_ORDER_SYNC_IN_PROGRESS');
  });

  it('should rethrow an unrelated error unchanged', async () => {
    const { service, controller } = setup();
    const unrelated = new BadRequestException('capability');
    service.requestSync.mockRejectedValue(unrelated);

    await expect(controller.sync(CONNECTION, { reference: ORDER_ID })).rejects.toBe(unrelated);
  });
});
