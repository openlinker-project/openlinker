/**
 * InPost Von Halsky returns - unit tests
 *
 * Discovery, one return, the buyer's comment and the rejection. The real client
 * runs. Only the network is replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import {
  isBuyerReturnCommentReader,
  isReturnDecliner,
  isReturnSourceReader,
} from '@openlinker/core/orders';
import {
  ReturnDeclineInvalidRequestError,
  ReturnDeclineRejectedBySourceError,
  type ReturnDeclineCommand,
} from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import { pln } from '../../../__tests__/vonhalsky-order.fixture';
import {
  BUYER_EMAIL,
  listOf,
  refundDetail,
  REFUND_ID,
  returnDetail,
  returnedUnit,
  RETURN_ID,
  returnRow,
  routedInpost,
  type RoutedInpost,
} from '../../../__tests__/vonhalsky-return.fixture';
import { answer, caught, ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';

type Json = Record<string, unknown>;

const REASONS = [
  { id: 'id-late', code: 'RETURN_TIME_EXCEEDED', description: 'Po terminie' },
  { id: 'id-damaged', code: 'PRODUCT_DAMAGED', description: 'Uszkodzony' },
  { id: 'id-other', code: 'OTHER', description: null },
];

async function setup(
  routes: Parameters<typeof routedInpost>[0],
): Promise<RoutedInpost & { adapter: VonHalskyOrderSourceAdapter }> {
  const inpost = await routedInpost(routes);
  return {
    ...inpost,
    adapter: new VonHalskyOrderSourceAdapter('connection-1', ORGANIZATION_ID, inpost.client),
  };
}

function oneReturn(detail: Json, ...listed: Json[]): Parameters<typeof routedInpost>[0] {
  return {
    [`GET /v2/returns/${RETURN_ID}`]: answer(200, detail),
    'GET /v2/orders/VH-1001/returns': listOf(...listed),
    [`GET /v2/refunds/${REFUND_ID}`]: answer(200, refundDetail()),
  };
}

describe('InPost Von Halsky returns', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('should offer the parts that core finds with a type guard', async () => {
    const { adapter } = await setup({});
    expect([
      isReturnSourceReader(adapter),
      isReturnDecliner(adapter),
      isBuyerReturnCommentReader(adapter),
    ]).toEqual([true, true, true]);
  });

  // A first read: no return event yet, so only the full list finds returns.
  describe('listReturnFeed', () => {
    const FIRST_READ = { fromCursor: null, limit: 30 };
    const NO_EVENTS = { 'GET /v1/orders/events': answer(200, { data: [] }) };

    it('should report the returns that wait for a decision', async () => {
      const { adapter, calls } = await setup({
        ...NO_EVENTS,
        'GET /v2/returns': listOf(returnRow()),
      });
      await expect(adapter.listReturnFeed(FIRST_READ)).resolves.toMatchObject({
        items: [
          {
            externalReturnId: RETURN_ID,
            externalOrderId: 'VH-1001',
            occurredAt: '2026-12-29T12:00:00.000Z',
            eventKey: RETURN_ID,
          },
        ],
      });
      expect(calls).toEqual([
        'GET /v1/orders/events?eventType=RETURN_CREATED&limit=1',
        'GET /v2/returns?status=NEW&limit=30&offset=0',
      ]);
    });

    it('should read every page and report a return once', async () => {
      const page = (ids: number[]): Response =>
        answer(200, {
          items: ids.map((id) => returnRow({ id: `r-${id}` })),
          page: { total: 31 },
        });
      const first = Array.from({ length: 30 }, (_, index) => index);
      const { adapter } = await setup({
        ...NO_EVENTS,
        'GET /v2/returns': [page(first), page([29, 30])],
      });
      expect((await adapter.listReturnFeed(FIRST_READ)).items).toHaveLength(31);
    });

    it('should leave out a row that cannot be read and say so', async () => {
      const { adapter } = await setup({
        ...NO_EVENTS,
        'GET /v2/returns': listOf(returnRow({ status: null }), returnRow({ id: 'r-2' })),
      });
      const { items } = await adapter.listReturnFeed(FIRST_READ);
      expect(items.map((item) => item.externalReturnId)).toEqual(['r-2']);
      expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining(RETURN_ID));
    });
  });

  describe('getReturn', () => {
    it('should join the refund of the detail with the reason of the list', async () => {
      const { adapter } = await setup(oneReturn(returnDetail(), returnRow()));
      const found = await adapter.getReturn({ externalReturnId: RETURN_ID });
      expect(found).toMatchObject({
        externalReturnId: RETURN_ID,
        externalOrderId: 'VH-1001',
        referenceNumber: 'ZW-1',
        rawStatus: 'NEW',
        isTerminalAtSource: false,
        lines: [
          {
            name: 'Buty testowe 42',
            quantity: 1,
            unitPrice: 49.99,
            reasonRaw: 'Zły rozmiar',
            reasonLabel: 'Zły rozmiar',
            reasonCode: 'reason-1',
            buyerComment: 'Za małe, proszę o zwrot',
          },
        ],
      });
      expect(found.settledAtSource).toBeUndefined();
      expect(found.isDeclinedAtSource).toBeUndefined();
    });

    it('should not pass on the name, email or phone of the buyer', async () => {
      const { adapter } = await setup(oneReturn(returnDetail(), returnRow()));
      const stored = JSON.stringify(await adapter.getReturn({ externalReturnId: RETURN_ID }));
      for (const secret of [BUYER_EMAIL, 'Testowa', '+48500100200']) {
        expect(stored).not.toContain(secret);
      }
    });

    it('should make one line of equal units, in the same order each time', async () => {
      const units = [returnedUnit(10), returnedUnit(49.99), returnedUnit(10)];
      const forward = await setup(oneReturn(returnDetail(), returnRow({ orderLines: units })));
      const backward = await setup(
        oneReturn(returnDetail(), returnRow({ orderLines: [...units].reverse() })),
      );
      const first = await forward.adapter.getReturn({ externalReturnId: RETURN_ID });
      const second = await backward.adapter.getReturn({ externalReturnId: RETURN_ID });
      expect(first.lines).toEqual(second.lines);
      expect(first.lines.map((line) => [line.unitPrice, line.quantity])).toEqual([
        [10, 2],
        [49.99, 1],
      ]);
    });

    it('should use the lines of the detail when the list does not hold the return', async () => {
      const { adapter } = await setup(oneReturn(returnDetail()));
      const { lines } = await adapter.getReturn({ externalReturnId: RETURN_ID });
      expect(lines).toHaveLength(1);
      expect(lines[0].reasonRaw).toBeUndefined();
    });

    it('should settle the return with the time of the refund after the buyer got the money', async () => {
      const paid = returnDetail({
        status: 'ACCEPTED',
        refundId: REFUND_ID,
        refundPaymentStatus: 'REFUNDED',
        refundAmount: pln(49.99),
      });
      const { adapter } = await setup(oneReturn(paid, returnRow({ status: 'ACCEPTED' })));
      await expect(adapter.getReturn({ externalReturnId: RETURN_ID })).resolves.toMatchObject({
        rawStatus: 'ACCEPTED/REFUNDED',
        isTerminalAtSource: true,
        settledAtSource: { state: 'refunded', at: '2026-12-29T13:00:10.000Z' },
      });
    });

    it.each(['NEW', 'DECLINED', 'PARTIALLY_REFUNDED'])(
      'should keep an accepted return open while its payment is %s',
      async (refundPaymentStatus) => {
        const detail = returnDetail({
          status: 'ACCEPTED',
          refundId: REFUND_ID,
          refundPaymentStatus,
        });
        const { adapter } = await setup(oneReturn(detail, returnRow()));
        const found = await adapter.getReturn({ externalReturnId: RETURN_ID });
        expect(found.isTerminalAtSource).toBe(false);
        expect(adapter.terminalRawStatuses).not.toContain(found.rawStatus);
        expect(found.settledAtSource).toBeUndefined();
      },
    );

    it('should report a rejected return as declined', async () => {
      const { adapter } = await setup(oneReturn(returnDetail({ status: 'REJECTED' }), returnRow()));
      const found = await adapter.getReturn({ externalReturnId: RETURN_ID });
      expect(found).toMatchObject({ isDeclinedAtSource: true, isTerminalAtSource: true });
      expect(adapter.terminalRawStatuses).toContain(found.rawStatus);
    });

    it('should answer 404 with the status that core reads', async () => {
      const { adapter } = await setup({
        [`GET /v2/returns/${RETURN_ID}`]: answer(404, { errorCode: 'NOT_FOUND' }),
      });
      expect(await caught(adapter.getReturn({ externalReturnId: RETURN_ID }))).toMatchObject({
        statusCode: 404,
      });
    });
  });

  it('should give the words of the buyer to the messages of the order', async () => {
    const { adapter } = await setup({
      'GET /v2/orders/VH-1001/returns': listOf(
        returnRow(),
        returnRow({ id: 'r-2', description: null, returnReason: null }),
      ),
    });
    await expect(adapter.getBuyerReturnComments({ externalOrderId: 'VH-1001' })).resolves.toEqual([
      {
        text: 'Za małe, proszę o zwrot',
        reason: 'Zły rozmiar',
        createdAt: '2026-12-29T12:00:00.000Z',
      },
    ]);
  });

  describe('declineReturn', () => {
    const REJECT = `POST /v2/returns/${RETURN_ID}/reject`;
    const command = (choice: Partial<ReturnDeclineCommand>): ReturnDeclineCommand =>
      ({ externalReturnId: RETURN_ID, reasonCode: '', ...choice }) as ReturnDeclineCommand;
    const routes = (
      reject: Response | Error,
      detail: Json = returnDetail(),
    ): Parameters<typeof routedInpost>[0] => ({
      'GET /v2/dictionaries/return-reject-reasons': answer(200, REASONS),
      [REJECT]: reject,
      [`GET /v2/returns/${RETURN_ID}`]: answer(200, detail),
    });

    it.each([
      ['its own code', { reasonCode: 'return_time_exceeded' }, 'id-late'],
      ['a reason with one matching code', { reason: 'damaged' as const }, 'id-damaged'],
      ['a reason that InPost does not have', { reason: 'wrong_item' as const }, 'id-other'],
    ])('should send the id of %s', async (_name, choice, rejectReasonId) => {
      const { adapter, writes } = await setup(routes(answer(200, {})));
      await expect(adapter.declineReturn(command(choice))).resolves.toEqual({
        declinedAt: null,
        rawStatus: 'REJECTED',
      });
      expect(writes).toEqual([{ call: REJECT, body: { rejectReasonId } }]);
    });

    it('should name the reasons of InPost when it does not have the given code', async () => {
      const { adapter, writes } = await setup(routes(answer(200, {})));
      const error = await caught(adapter.declineReturn(command({ reasonCode: 'NONE_SUCH' })));
      expect(error).toBeInstanceOf(ReturnDeclineInvalidRequestError);
      expect((error as Error).message).toContain('RETURN_TIME_EXCEEDED (Po terminie)');
      expect(writes).toEqual([]);
    });

    it('should pass on a refusal of InPost', async () => {
      const { adapter } = await setup(routes(answer(409, { errorCode: 'CONFLICT' })));
      expect(await caught(adapter.declineReturn(command({ reason: 'late' })))).toBeInstanceOf(
        ReturnDeclineRejectedBySourceError,
      );
    });

    it('should succeed when InPost refuses because the return is rejected already', async () => {
      const { adapter } = await setup(
        routes(answer(409, { errorCode: 'CONFLICT' }), returnDetail({ status: 'REJECTED' })),
      );
      await expect(adapter.declineReturn(command({ reason: 'late' }))).resolves.toMatchObject({
        rawStatus: 'REJECTED',
      });
    });

    it('should not call a lost answer a refusal, and should send it once', async () => {
      const { adapter, writes } = await setup(routes(answer(502)));
      expect(await caught(adapter.declineReturn(command({ reason: 'late' })))).toMatchObject({
        name: 'VonHalskyAmbiguousWriteException',
      });
      expect(writes).toHaveLength(1);
    });
  });
});
