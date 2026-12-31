/**
 * InPost Von Halsky claims - unit tests
 *
 * Discovery, one claim and the seller's decision. An accepted money claim pays
 * the buyer, and InPost has no idempotency key, so these tests pin what is sent,
 * how many times, and which connection may send it. The real client runs. Only
 * the network is replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import { isComplaintResponder, type ComplaintDecisionCommand } from '@openlinker/core/orders';
import {
  ComplaintRefusedByChannelError,
  ReturnDeclineRejectedBySourceError,
} from '@openlinker/core/returns';
import { Logger } from '@openlinker/shared/logging';

import {
  CLAIM_EXTERNAL_ID,
  CLAIM_ID,
  CLAIM_REASONS,
  claimDetail,
  claimRow,
} from '../../../__tests__/vonhalsky-claim.fixture';
import { lockerOrder, pln, refundRow } from '../../../__tests__/vonhalsky-order.fixture';
import {
  BUYER_EMAIL,
  listOf,
  refundDetail,
  REFUND_ID,
  RETURN_ID,
  returnRow,
  routedInpost,
  type RoutedInpost,
} from '../../../__tests__/vonhalsky-return.fixture';
import { answer, caught, ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';
import { VonHalskyRefundingOrderSourceAdapter } from '../vonhalsky-refunding-order-source.adapter';

type Routes = Parameters<typeof routedInpost>[0];

const CLAIMS = 'GET /v2/claims';
const CLAIM = `GET /v2/orders/VH-1001/claims/${CLAIM_ID}`;
const ACCEPT = `POST /v2/claims/${CLAIM_ID}/accept`;
const ACCEPT_REPAIR = `POST /v2/claims/${CLAIM_ID}/accept-non-financial`;
const REJECT = `POST /v2/claims/${CLAIM_ID}/reject`;
const REFUNDS = 'GET /v2/refunds';

const ROUTES: Routes = {
  [CLAIM]: answer(200, claimDetail()),
  [CLAIMS]: listOf(claimRow()),
  'GET /v2/returns': listOf(returnRow()),
  'GET /v2/dictionaries/claim-reject-reasons': answer(200, CLAIM_REASONS),
  'GET /v1/orders/VH-1001': answer(200, lockerOrder()),
  [REFUNDS]: listOf(),
  [`GET /v2/refunds/${REFUND_ID}`]: answer(200, refundDetail()),
  [ACCEPT]: answer(200, { refundId: REFUND_ID }),
  [ACCEPT_REPAIR]: answer(200),
  [REJECT]: answer(200),
};

const decision = (overrides: Partial<ComplaintDecisionCommand> = {}): ComplaintDecisionCommand => ({
  externalReturnId: CLAIM_EXTERNAL_ID,
  decision: 'refund',
  message: 'Zwracamy pieniądze',
  ...overrides,
});

async function setup(
  routes: Routes = {},
  Adapter: typeof VonHalskyOrderSourceAdapter = VonHalskyRefundingOrderSourceAdapter,
): Promise<RoutedInpost & { adapter: VonHalskyOrderSourceAdapter }> {
  const inpost = await routedInpost({ ...ROUTES, ...routes });
  return { ...inpost, adapter: new Adapter('connection-1', ORGANIZATION_ID, inpost.client) };
}

async function refusal(run: Promise<unknown>): Promise<string> {
  const error = await caught(run);
  expect(error).toBeInstanceOf(ComplaintRefusedByChannelError);
  return (error as Error).message;
}

describe('InPost Von Halsky claims', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('reading', () => {
    it('should list the waiting claims after the waiting returns', async () => {
      const { adapter, calls } = await setup();
      const { items } = await adapter.listReturnFeed();
      expect(items.map(({ externalReturnId }) => externalReturnId)).toEqual([
        RETURN_ID,
        CLAIM_EXTERNAL_ID,
      ]);
      expect(calls).toContain('GET /v2/claims?states=NEW&limit=30&offset=0');
    });

    it('should still list the returns when the claims cannot be read', async () => {
      const { adapter } = await setup({ [CLAIMS]: answer(403, { detail: 'no access' }) });
      const { items } = await adapter.listReturnFeed();
      expect(items.map(({ externalReturnId }) => externalReturnId)).toEqual([RETURN_ID]);
    });

    it('should show what the buyer asks for and until when, without contact data', async () => {
      const { adapter } = await setup();
      const claim = await adapter.getReturn({ externalReturnId: CLAIM_EXTERNAL_ID });
      expect(claim).toMatchObject({
        externalReturnId: CLAIM_EXTERNAL_ID,
        externalOrderId: 'VH-1001',
        referenceNumber: 'RE-1',
        rawStatus: 'NEW',
        isTerminalAtSource: false,
        complaint: { deadlineAt: '2027-01-12T12:00:00.000Z', customerWants: 'refund' },
      });
      expect(JSON.stringify(claim.lines)).toContain('Podeszwa się odkleja');
      const stored = JSON.stringify(claim);
      expect(stored).not.toContain(BUYER_EMAIL);
      expect(stored).not.toContain('Testowa');
    });

    it.each([
      ['REFUND', 'refund'],
      ['PARTIAL_REFUND', 'partial_refund'],
      ['REPAIR', 'repair'],
      ['REPLACEMENT', 'exchange'],
      ['SOMETHING_NEW', null],
    ])('should read the wish %s as %s', async (resolution, customerWants) => {
      const { adapter } = await setup({ [CLAIM]: answer(200, claimDetail(resolution)) });
      const { complaint } = await adapter.getReturn({ externalReturnId: CLAIM_EXTERNAL_ID });
      expect(complaint?.customerWants).toBe(customerWants);
    });

    it('should keep an accepted money claim open until the buyer is paid', async () => {
      const approved = claimDetail('REFUND', {
        state: 'APPROVED',
        financialClaim: { claimValue: pln(49.99), refundId: REFUND_ID },
      });
      const { adapter } = await setup({
        [CLAIM]: answer(200, approved),
        [`GET /v2/refunds/${REFUND_ID}`]: [
          answer(200, refundDetail({ refundPaymentStatus: 'DECLINED' })),
          answer(200, refundDetail()),
        ],
      });
      const declined = await adapter.getReturn({ externalReturnId: CLAIM_EXTERNAL_ID });
      expect(declined).toMatchObject({ rawStatus: 'APPROVED/DECLINED', isTerminalAtSource: false });
      expect(declined.settledAtSource).toBeUndefined();
      const paid = await adapter.getReturn({ externalReturnId: CLAIM_EXTERNAL_ID });
      expect(paid).toMatchObject({
        rawStatus: 'APPROVED/REFUNDED',
        isTerminalAtSource: true,
        settledAtSource: { state: 'refunded', at: '2026-12-29T13:00:10.000Z' },
      });
    });

    it.each([
      ['APPROVED', 'REPAIR', 'APPROVED/REPAIR'],
      ['REJECTED', 'REFUND', 'REJECTED'],
    ])('should read %s for %s as finished', async (state, resolution, rawStatus) => {
      const { adapter } = await setup({ [CLAIM]: answer(200, claimDetail(resolution, { state })) });
      await expect(
        adapter.getReturn({ externalReturnId: CLAIM_EXTERNAL_ID }),
      ).resolves.toMatchObject({ rawStatus, isTerminalAtSource: true });
      expect(adapter.terminalRawStatuses).toContain(rawStatus);
    });
  });

  describe('a claim for money', () => {
    it('should pay the value of the claim once', async () => {
      const { adapter, writes } = await setup();
      await adapter.decideComplaint(decision());
      expect(writes).toEqual([{ call: ACCEPT, body: { refundAmount: pln(49.99) } }]);
    });

    it('should pay the amount that the operator entered', async () => {
      const { adapter, writes } = await setup({
        [CLAIM]: answer(200, claimDetail('PARTIAL_REFUND')),
      });
      await adapter.decideComplaint(
        decision({ decision: 'partial_refund', partialRefund: { amount: '20.50', currency: 'PLN' } }),
      );
      expect(writes).toEqual([{ call: ACCEPT, body: { refundAmount: pln(20.5) } }]);
    });

    it('should not pay in full when the buyer asks for a part', async () => {
      const { adapter, writes } = await setup({
        [CLAIM]: answer(200, claimDetail('PARTIAL_REFUND')),
      });
      expect(await refusal(adapter.decideComplaint(decision()))).toContain('enter the amount');
      expect(writes).toEqual([]);
    });

    it('should not pay a claim without a stated value', async () => {
      const { adapter, writes } = await setup({
        [CLAIM]: answer(200, claimDetail('REFUND', { claimValue: null })),
      });
      expect(await refusal(adapter.decideComplaint(decision()))).toContain('enter the amount');
      expect(writes).toEqual([]);
    });

    it('should not pay more than the order has left', async () => {
      const { adapter, writes } = await setup({
        [REFUNDS]: listOf(refundRow({ refundAmount: lockerOrder().finalPrice })),
      });
      expect(await refusal(adapter.decideComplaint(decision()))).toContain('Nothing was sent');
      expect(writes).toEqual([]);
    });

    it('should send nothing on a connection that must not send refunds', async () => {
      const { adapter, writes } = await setup({}, VonHalskyOrderSourceAdapter);
      expect(await refusal(adapter.decideComplaint(decision()))).toContain('Send refunds to InPost');
      expect(writes).toEqual([]);
    });

    it('should not refuse when the result is unknown, and not send it again', async () => {
      const { adapter, writes } = await setup({ [ACCEPT]: new Error('socket hang up') });
      const error = await caught(adapter.decideComplaint(decision()));
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(ComplaintRefusedByChannelError);
      expect(writes).toHaveLength(1);
    });

    it.each([500, 503, 408])('should not refuse after HTTP %s', async (status) => {
      const { adapter, writes } = await setup({ [ACCEPT]: answer(status, { detail: 'x' }) });
      const error = await caught(adapter.decideComplaint(decision()));
      expect(error).not.toBeInstanceOf(ComplaintRefusedByChannelError);
      expect(writes).toHaveLength(1);
    });

    it('should give the words of InPost when it refuses', async () => {
      const { adapter } = await setup({ [ACCEPT]: answer(422, { detail: 'Claim expired' }) });
      await refusal(adapter.decideComplaint(decision()));
    });
  });

  describe('a claim without money', () => {
    it.each([
      ['REPAIR', 'repair'],
      ['REPLACEMENT', 'exchange'],
    ] as const)('should accept %s, also without the refund switch', async (resolution, wanted) => {
      const { adapter, writes } = await setup(
        { [CLAIM]: answer(200, claimDetail(resolution)) },
        VonHalskyOrderSourceAdapter,
      );
      await adapter.decideComplaint(decision({ decision: wanted }));
      expect(writes).toEqual([{ call: ACCEPT_REPAIR, body: undefined }]);
    });

    it.each([
      ['REPAIR', 'refund', 'a repair'],
      ['REPAIR', 'exchange', 'a repair'],
      ['REFUND', 'repair', 'a refund'],
    ] as const)('should not accept %s with %s', async (resolution, wanted, name) => {
      const { adapter, writes } = await setup({ [CLAIM]: answer(200, claimDetail(resolution)) });
      expect(await refusal(adapter.decideComplaint(decision({ decision: wanted })))).toContain(name);
      expect(writes).toEqual([]);
    });
  });

  describe('a rejection', () => {
    it.each(['REFUND', 'REPAIR'])('should reject %s with the reason and the message', async (resolution) => {
      const { adapter, writes } = await setup({ [CLAIM]: answer(200, claimDetail(resolution)) });
      await adapter.decideComplaint(
        decision({ decision: 'reject', message: 'Brak wady', rejectReason: 'no_defect' }),
      );
      expect(writes).toEqual([
        {
          call: REJECT,
          body: { rejectReasonId: 'claim-reason-1', rejectReasonDescription: 'Brak wady' },
        },
      ]);
    });

    it('should name the reasons when the operator chose none that InPost has', async () => {
      const { adapter, writes } = await setup();
      const message = await refusal(
        adapter.decideComplaint(decision({ decision: 'reject', rejectReason: 'GONE' })),
      );
      expect(message).toContain('NO_DEFECT (Brak wady)');
      expect(writes).toEqual([]);
    });

    it('should offer the reasons with their labels', async () => {
      const { adapter } = await setup();
      await expect(adapter.listComplaintRejectReasons()).resolves.toEqual([
        { code: 'NO_DEFECT', label: 'Brak wady' },
        { code: 'OTHER', label: 'OTHER' },
      ]);
    });
  });

  it.each([
    ['refund', 'APPROVED'],
    ['repair', 'APPROVED'],
    ['reject', 'REJECTED'],
  ] as const)('should refuse a second decision (%s after %s)', async (second, state) => {
    const { adapter, writes } = await setup({
      [CLAIM]: answer(200, claimDetail('REFUND', { state })),
    });
    expect(await refusal(adapter.decideComplaint(decision({ decision: second })))).toContain(
      'allows only one',
    );
    expect(writes).toEqual([]);
  });

  it('should send nothing when the claim cannot be read before the decision', async () => {
    const { adapter, writes } = await setup({ [CLAIM]: answer(500, { detail: 'x' }) });
    expect(await refusal(adapter.decideComplaint(decision()))).toContain('nothing was sent');
    expect(writes).toEqual([]);
  });

  describe('beside the returns', () => {
    it('should not reject or refund a claim as a return', async () => {
      const { adapter, writes } = await setup();
      await expect(
        adapter.declineReturn({
          externalReturnId: CLAIM_EXTERNAL_ID,
          reasonCode: 'OTHER',
          idempotencyKey: 'key',
        } as never),
      ).rejects.toBeInstanceOf(ReturnDeclineRejectedBySourceError);
      await expect(
        (adapter as VonHalskyRefundingOrderSourceAdapter).executeRefund({
          externalOrderId: 'VH-1001',
          externalReturnId: CLAIM_EXTERNAL_ID,
          amount: '49.99',
          currency: 'PLN',
          reason: 'withdrawal',
          note: null,
          idempotencyKey: 'key',
          lines: [],
        }),
      ).resolves.toMatchObject({ outcome: 'denied' });
      expect(writes).toEqual([]);
    });

    it('should not decide a return as a claim', async () => {
      const { adapter, calls } = await setup();
      await refusal(adapter.decideComplaint(decision({ externalReturnId: RETURN_ID })));
      expect(calls).toEqual([]);
    });

    it('should read the payment of an accepted claim', async () => {
      const { adapter } = await setup({
        [CLAIM]: answer(
          200,
          claimDetail('REFUND', { state: 'APPROVED', financialClaim: { refundId: REFUND_ID } }),
        ),
      });
      await expect(
        adapter.readRefundPayment({
          externalOrderId: 'VH-1001',
          externalReturnId: CLAIM_EXTERNAL_ID,
          providerRefundId: null,
        }),
      ).resolves.toMatchObject({ providerRefundId: REFUND_ID });
    });
  });

  it('should refuse the question about the item without a call', async () => {
    const { adapter, calls } = await setup();
    expect(isComplaintResponder(adapter)).toBe(true);
    await refusal(adapter.answerComplaintItemReturn());
    expect(calls).toEqual([]);
  });
});
