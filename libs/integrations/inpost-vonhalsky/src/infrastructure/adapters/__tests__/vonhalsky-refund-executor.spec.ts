/**
 * InPost Von Halsky Refund Executor - unit tests
 *
 * Real money, and InPost has no idempotency key. So these tests pin three
 * things: what is sent and how many times, which answers mean "nothing was
 * sent", and that every unclear answer throws. The real client runs. Only the
 * network is replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import type { ExecuteRefundCommand, RefundExecutionResult } from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { lockerOrder, pln, refundRow } from '../../../__tests__/vonhalsky-order.fixture';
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
import { VonHalskyRefundExecutor } from '../vonhalsky-refund-executor';
import { VonHalskyRefundReader } from '../vonhalsky-refund-reader';
import { VonHalskyReturnReader } from '../vonhalsky-return-reader';

type Json = Record<string, unknown>;
type Routes = Parameters<typeof routedInpost>[0];

const RETURN = `GET /v2/returns/${RETURN_ID}`;
const ACCEPT = `POST /v2/returns/${RETURN_ID}/accept`;
const ORDER = 'GET /v1/orders/VH-1001';
const ORDER_REFUND = 'POST /v2/orders/VH-1001/refund';
const REFUNDS = 'GET /v2/refunds';
const REFUND = `GET /v2/refunds/${REFUND_ID}`;

const ROUTES: Routes = {
  [RETURN]: answer(200, returnDetail()),
  [ORDER]: answer(200, lockerOrder()),
  [REFUNDS]: listOf(),
  [REFUND]: answer(200, refundDetail()),
  [ACCEPT]: answer(200, { refundId: REFUND_ID }),
  [ORDER_REFUND]: answer(200, { refundId: REFUND_ID, status: 'PENDING' }),
};

const command = (overrides: Partial<ExecuteRefundCommand> = {}): ExecuteRefundCommand => ({
  externalOrderId: 'VH-1001',
  externalReturnId: RETURN_ID,
  amount: '49.99',
  currency: 'PLN',
  reason: 'withdrawal',
  note: null,
  idempotencyKey: 'refund:ol_return_1:line-1',
  lines: [],
  ...overrides,
});

const handRecorded = (overrides: Partial<ExecuteRefundCommand> = {}): ExecuteRefundCommand =>
  command({ externalReturnId: null, ...overrides });

async function setup(
  routes: Routes = {},
): Promise<RoutedInpost & { executor: VonHalskyRefundExecutor }> {
  const inpost = await routedInpost({ ...ROUTES, ...routes });
  const refunds = new VonHalskyRefundReader('connection-1', ORGANIZATION_ID, inpost.client);
  const returns = new VonHalskyReturnReader(
    'connection-1',
    ORGANIZATION_ID,
    inpost.client,
    refunds,
  );
  return {
    ...inpost,
    executor: new VonHalskyRefundExecutor(
      'connection-1',
      ORGANIZATION_ID,
      inpost.client,
      returns,
      refunds,
      [0, 0],
    ),
  };
}

const PAID: RefundExecutionResult = {
  outcome: 'refunded',
  providerRefundId: REFUND_ID,
  refundedAt: new Date('2026-12-29T13:00:10.000Z'),
  providerMessage: null,
};

describe('VonHalskyRefundExecutor', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('a return from InPost', () => {
    it('should accept the return once with the amount and report the payment', async () => {
      const { executor, writes } = await setup();
      await expect(executor.executeRefund(command())).resolves.toEqual(PAID);
      expect(writes).toEqual([{ call: ACCEPT, body: { refundAmount: pln(49.99) } }]);
    });

    it('should read the refund id from the return when the answer has none', async () => {
      const { executor } = await setup({
        [ACCEPT]: answer(200, {}),
        [RETURN]: [
          answer(200, returnDetail()),
          answer(200, returnDetail({ status: 'ACCEPTED', refundId: REFUND_ID })),
        ],
      });
      await expect(executor.executeRefund(command())).resolves.toMatchObject({
        providerRefundId: REFUND_ID,
      });
    });

    it('should throw when InPost accepted the return and names no refund', async () => {
      const { executor, writes } = await setup({
        [ACCEPT]: answer(200, {}),
        [RETURN]: [
          answer(200, returnDetail()),
          answer(200, returnDetail({ status: 'ACCEPTED' })),
        ],
      });
      expect(await caught(executor.executeRefund(command()))).toMatchObject({
        name: 'VonHalskyRefundInDoubtException',
      });
      expect(writes).toHaveLength(1);
    });

    it('should keep a declined payment as accepted, because only a retry can repeat it', async () => {
      const { executor } = await setup({
        [REFUND]: answer(
          200,
          refundDetail({
            refundPaymentStatus: 'DECLINED',
            paymentDeclinedReason: 'MERCHANT_INSUFFICIENT_BALANCE',
          }),
        ),
      });
      const result = await executor.executeRefund(command());
      expect(result).toMatchObject({ outcome: 'accepted', providerRefundId: REFUND_ID });
      expect(result.providerMessage).toContain('not enough money');
    });

    it('should send nothing for a return that is rejected in InPost', async () => {
      const { executor, writes } = await setup({
        [RETURN]: answer(200, returnDetail({ status: 'REJECTED' })),
      });
      await expect(executor.executeRefund(command())).resolves.toMatchObject({ outcome: 'denied' });
      expect(writes).toEqual([]);
    });

    it('should take over the refund of a return that is already accepted with this amount', async () => {
      const { executor, writes } = await setup({
        [RETURN]: answer(
          200,
          returnDetail({ status: 'ACCEPTED', refundId: REFUND_ID, refundAmount: pln(49.99) }),
        ),
      });
      await expect(executor.executeRefund(command())).resolves.toEqual(PAID);
      expect(writes).toEqual([]);
    });

    it('should not take over a refund of another amount', async () => {
      const { executor, writes } = await setup({
        [RETURN]: answer(
          200,
          returnDetail({ status: 'ACCEPTED', refundId: REFUND_ID, refundAmount: pln(20) }),
        ),
      });
      const result = await executor.executeRefund(command());
      expect(result).toMatchObject({ outcome: 'denied', providerRefundId: null });
      expect(result.providerMessage).toContain('20.00 PLN');
      expect(writes).toEqual([]);
    });

    it('should report the refund when somebody accepted the return a moment earlier', async () => {
      const { executor, writes } = await setup({
        [ACCEPT]: answer(409, { errorCode: 'CONFLICT' }),
        [RETURN]: [
          answer(200, returnDetail()),
          answer(
            200,
            returnDetail({ status: 'ACCEPTED', refundId: REFUND_ID, refundAmount: pln(49.99) }),
          ),
        ],
      });
      await expect(executor.executeRefund(command())).resolves.toEqual(PAID);
      expect(writes).toHaveLength(1);
    });
  });

  describe('a return recorded in OpenLinker', () => {
    it('should refund the order once with the amount', async () => {
      const { executor, writes } = await setup();
      await expect(executor.executeRefund(handRecorded())).resolves.toEqual(PAID);
      expect(writes).toEqual([{ call: ORDER_REFUND, body: { amount: pln(49.99) } }]);
    });

    it('should not call a payment that is still running a success', async () => {
      const { executor } = await setup({
        [REFUND]: answer(200, refundDetail({ refundPaymentStatus: 'NEW' })),
      });
      await expect(executor.executeRefund(handRecorded())).resolves.toMatchObject({
        outcome: 'accepted',
        providerRefundId: REFUND_ID,
        refundedAt: null,
      });
    });

    it('should keep the refund id when the refund cannot be read back', async () => {
      const { executor } = await setup({ [REFUND]: answer(500) });
      await expect(executor.executeRefund(handRecorded())).resolves.toMatchObject({
        outcome: 'accepted',
        providerRefundId: REFUND_ID,
      });
    });

    it.each(['PENDING', 'FAILED'])(
      'should be denied after a declined payment (%s), because InPost cannot repeat it',
      async (status) => {
        const { executor } = await setup({
          [ORDER_REFUND]: answer(200, { refundId: REFUND_ID, status }),
          [REFUND]: answer(200, refundDetail({ refundPaymentStatus: 'DECLINED' })),
        });
        await expect(executor.executeRefund(handRecorded())).resolves.toMatchObject({
          outcome: 'denied',
          providerRefundId: REFUND_ID,
        });
      },
    );

    it.each([
      ['FAILED, but the refund is not declined', { refundId: REFUND_ID, status: 'FAILED' }],
      ['an unknown status', { refundId: REFUND_ID, status: 'SETTLING' }],
      ['no refund id', { status: 'PENDING' }],
      ['an empty answer', {}],
    ])('should throw on %s', async (_name, body: Json) => {
      const { executor, writes } = await setup({ [ORDER_REFUND]: answer(200, body) });
      expect(await caught(executor.executeRefund(handRecorded()))).toMatchObject({
        name: 'VonHalskyRefundInDoubtException',
      });
      expect(writes).toHaveLength(1);
    });

    it('should send nothing without an InPost order', async () => {
      const { executor, calls } = await setup();
      await expect(
        executor.executeRefund(handRecorded({ externalOrderId: null })),
      ).resolves.toMatchObject({ outcome: 'denied' });
      expect(calls).toEqual([]);
    });
  });

  describe.each([
    ['accept', ACCEPT, command()],
    ['order refund', ORDER_REFUND, handRecorded()],
  ])('the %s call', (_name, route, refund) => {
    it.each([
      ['a server error', answer(500)],
      ['a gateway error', answer(502)],
      ['a request timeout', answer(408)],
      ['a lost answer', new Error('socket hang up')],
      ['an answer that is not JSON', answer(200, '<html>')],
    ])('should throw after %s and never send it again', async (_case, reply) => {
      const { executor, writes } = await setup({ [route]: reply });
      await caught(executor.executeRefund(refund));
      expect(writes).toHaveLength(1);
    });

    it.each([400, 404, 409, 422])(
      'should be denied after a refusal with %i, with the words of InPost',
      async (status) => {
        const { executor, writes } = await setup({
          [route]: answer(status, { errorCode: 'REFUSED', errorMessage: 'Kwota za duża' }),
        });
        const result = await executor.executeRefund(refund);
        expect(result.outcome).toBe('denied');
        expect(result.providerMessage).toContain('Kwota za duża');
        expect(writes).toHaveLength(1);
      },
    );

    it.each([
      ['more than the order was worth', {}, { amount: '59.99' }],
      ['more than is left after an earlier refund', { [REFUNDS]: listOf(refundRow({ refundAmount: pln(20) })) }, {}],
      [
        'more than is left after a refund that still runs',
        { [REFUNDS]: listOf(refundRow({ refundAmount: pln(20), refundPaymentStatus: 'NEW' })) },
        {},
      ],
      [
        'any amount beside a refund without a readable amount',
        { [REFUNDS]: listOf(refundRow({ refundAmount: null })) },
        {},
      ],
      ['another currency', {}, { currency: 'EUR' }],
      ['a part of a grosz', {}, { amount: '10.001' }],
      ['zero', {}, { amount: '0' }],
      ['a failed read of the refunds', { [REFUNDS]: answer(500) }, {}],
      ['a failed read of the order', { [ORDER]: answer(404) }, {}],
    ])('should not be sent for %s', async (_case, routes: Routes, change) => {
      const { executor, writes } = await setup(routes);
      const result = await executor.executeRefund({ ...refund, ...change });
      expect(result).toMatchObject({ outcome: 'denied', providerRefundId: null });
      expect(result.providerMessage).not.toBeNull();
      expect(writes).toEqual([]);
    });

    it('should not count a declined or a rejected refund against the order', async () => {
      const { executor, writes } = await setup({
        [REFUNDS]: listOf(
          refundRow({ id: 'r-1', refundPaymentStatus: 'DECLINED' }),
          refundRow({ id: 'r-2', status: 'REJECTED', refundPaymentStatus: null }),
        ),
      });
      await executor.executeRefund(refund);
      expect(writes).toHaveLength(1);
    });
  });
});
