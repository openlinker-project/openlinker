/**
 * InPost Von Halsky refund payments and refund feed - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import {
  isRefundExecutor,
  isRefundFeedReader,
  isRefundPaymentReader,
  isRefundPaymentRetrier,
  RefundPaymentRetryRefusedError,
  type SourceRefundPaymentQuery,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { refundRow } from '../../../__tests__/vonhalsky-order.fixture';
import {
  listOf,
  refundDetail,
  REFUND_ID,
  returnDetail,
  RETURN_ID,
  routedInpost,
  type RoutedInpost,
} from '../../../__tests__/vonhalsky-return.fixture';
import { answer, caught, ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';
import { VonHalskyRefundingOrderSourceAdapter } from '../vonhalsky-refunding-order-source.adapter';

const REFUND = `GET /v2/refunds/${REFUND_ID}`;
const RETRY = `POST /v2/refunds/${REFUND_ID}/payments/retry`;
const WATERMARK = '2026-12-29T13:00:00.000Z';
const FIRST_PAGE =
  'GET /v2/refunds?refundPaymentStatus=REFUNDED&sortBy=LAST_UPDATED&sortOrder=DESC&limit=30&offset=0';

async function setup(
  routes: Parameters<typeof routedInpost>[0],
): Promise<RoutedInpost & { adapter: VonHalskyRefundingOrderSourceAdapter }> {
  const inpost = await routedInpost(routes);
  return {
    ...inpost,
    adapter: new VonHalskyRefundingOrderSourceAdapter(
      'connection-1',
      ORGANIZATION_ID,
      inpost.client,
    ),
  };
}

const query = (overrides: Partial<SourceRefundPaymentQuery> = {}): SourceRefundPaymentQuery => ({
  externalReturnId: RETURN_ID,
  externalOrderId: 'VH-1001',
  providerRefundId: null,
  ...overrides,
});

describe('InPost Von Halsky refund payments', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('should give the two calls that move money to the refunding class only', async () => {
    const { client } = await routedInpost({});
    const plain = new VonHalskyOrderSourceAdapter('connection-1', ORGANIZATION_ID, client);
    const paying = new VonHalskyRefundingOrderSourceAdapter(
      'connection-1',
      ORGANIZATION_ID,
      client,
    );
    expect([isRefundExecutor(plain), isRefundPaymentRetrier(plain)]).toEqual([false, false]);
    expect([isRefundExecutor(paying), isRefundPaymentRetrier(paying)]).toEqual([true, true]);
    expect([isRefundPaymentReader(plain), isRefundFeedReader(plain)]).toEqual([true, true]);
  });

  describe('readRefundPayment', () => {
    it('should show why the payment of a return was declined, and that it can be retried', async () => {
      const { adapter } = await setup({
        [`GET /v2/returns/${RETURN_ID}`]: answer(200, returnDetail({ refundId: REFUND_ID })),
        [REFUND]: answer(
          200,
          refundDetail({
            refundPaymentStatus: 'DECLINED',
            paymentDeclinedReason: 'MERCHANT_INSUFFICIENT_BALANCE',
          }),
        ),
      });
      await expect(adapter.readRefundPayment(query())).resolves.toEqual({
        providerRefundId: REFUND_ID,
        state: 'declined',
        changedAt: new Date('2026-12-29T13:00:10.000Z'),
        declineReason: 'MERCHANT_INSUFFICIENT_BALANCE',
        retryable: true,
      });
    });

    it('should find the refund of a hand-recorded return by its id, without a retry', async () => {
      const { adapter } = await setup({
        [REFUND]: answer(200, refundDetail({ refundPaymentStatus: null })),
      });
      await expect(
        adapter.readRefundPayment(query({ externalReturnId: null, providerRefundId: REFUND_ID })),
      ).resolves.toMatchObject({ state: 'pending', retryable: false });
    });

    it('should answer null for a return without a refund', async () => {
      const { adapter } = await setup({
        [`GET /v2/returns/${RETURN_ID}`]: answer(200, returnDetail()),
      });
      await expect(adapter.readRefundPayment(query())).resolves.toBeNull();
    });
  });

  describe('retryRefundPayment', () => {
    it('should send one call without a body', async () => {
      const { adapter, writes } = await setup({ [RETRY]: answer(202) });
      await expect(
        adapter.retryRefundPayment({ providerRefundId: REFUND_ID }),
      ).resolves.toBeUndefined();
      expect(writes).toEqual([{ call: RETRY, body: undefined }]);
    });

    it('should report a refusal as certain', async () => {
      const { adapter } = await setup({ [RETRY]: answer(409, { errorCode: 'CONFLICT' }) });
      expect(
        await caught(adapter.retryRefundPayment({ providerRefundId: REFUND_ID })),
      ).toBeInstanceOf(RefundPaymentRetryRefusedError);
    });

    it.each([
      ['a server error', answer(503)],
      ['a lost answer', new Error('socket hang up')],
    ])('should not call %s a refusal, and should not send it again', async (_name, reply) => {
      const { adapter, writes } = await setup({ [RETRY]: reply });
      expect(
        await caught(adapter.retryRefundPayment({ providerRefundId: REFUND_ID })),
      ).not.toBeInstanceOf(RefundPaymentRetryRefusedError);
      expect(writes).toHaveLength(1);
    });
  });

  describe('listRefundFeed', () => {
    const row = (id: string, updatedAt: string, orderId = 'VH-1001'): Record<string, unknown> =>
      refundRow({ id, updatedAt, orderId });

    it('should cost one read when nothing changed', async () => {
      const old = Array.from({ length: 30 }, (_, index) =>
        row(`r-${index}`, '2026-12-29T09:00:00.000Z'),
      );
      const { adapter, calls } = await setup({ 'GET /v2/refunds': listOf(...old) });
      await expect(adapter.listRefundFeed({ fromCursor: WATERMARK })).resolves.toEqual({
        items: [],
        nextCursor: WATERMARK,
      });
      expect(calls).toEqual([FIRST_PAGE]);
    });

    it('should report the refunds since the position and move to the newest', async () => {
      const { adapter } = await setup({
        'GET /v2/refunds': listOf(
          row('r-new', '2026-12-29T14:00:00.000Z'),
          row('r-late', '2026-12-29T12:55:00.000Z', 'VH-1002'),
          row('r-old', '2026-12-29T12:00:00.000Z'),
        ),
      });
      await expect(adapter.listRefundFeed({ fromCursor: WATERMARK })).resolves.toEqual({
        items: [
          {
            externalRefundId: 'r-new',
            externalOrderId: 'VH-1001',
            occurredAt: '2026-12-29T14:00:00.000Z',
          },
          {
            externalRefundId: 'r-late',
            externalOrderId: 'VH-1002',
            occurredAt: '2026-12-29T12:55:00.000Z',
          },
        ],
        nextCursor: '2026-12-29T14:00:00.000Z',
      });
    });

    it('should only take the position on the first poll', async () => {
      const { adapter } = await setup({
        'GET /v2/refunds': listOf(row('r-1', '2026-12-29T14:00:00.000Z')),
      });
      await expect(adapter.listRefundFeed({ fromCursor: null })).resolves.toEqual({
        items: [],
        nextCursor: '2026-12-29T14:00:00.000Z',
      });
    });

    it('should not miss the first refund of a store that had none', async () => {
      const { adapter } = await setup({
        'GET /v2/refunds': [listOf(), listOf(row('r-1', '2026-12-29T14:00:00.000Z'))],
      });
      const { nextCursor } = await adapter.listRefundFeed({ fromCursor: null });
      const second = await adapter.listRefundFeed({ fromCursor: nextCursor });
      expect(second.items).toHaveLength(1);
    });

    it('should not fall back to the start when the position cannot be read', async () => {
      const { adapter, calls } = await setup({ 'GET /v2/refunds': listOf() });
      await expect(adapter.listRefundFeed({ fromCursor: 'broken' })).rejects.toThrow('position');
      expect(calls).toEqual([]);
    });
  });
});
