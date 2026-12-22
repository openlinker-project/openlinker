import { ComplaintRefusedByChannelError } from '@openlinker/core/returns';

import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../../http/allegro-http-client.interface';
import {
  answerAllegroClaimItemReturn,
  decideAllegroClaim,
  listAllegroClaimFeedItems,
  toIncomingClaim,
} from '../allegro-claims';

const ok = <T>(data: T) => ({ data, status: 200, headers: {} });

function client(): jest.Mocked<IAllegroHttpClient> {
  return { get: jest.fn(), post: jest.fn(), put: jest.fn(), putBinary: jest.fn() } as unknown as jest.Mocked<IAllegroHttpClient>;
}

const CLAIM = {
  id: 'c-1',
  type: 'CLAIM',
  referenceNumber: 'R-1',
  decisionDueDate: '2027-01-04T22:59:59Z',
  openedDate: '2026-12-21T16:36:46Z',
  checkoutForm: { id: 'order-1' },
  currentState: { status: 'CLAIM_SUBMITTED' },
  expectations: [{ name: 'REPAIR' }],
  offer: { id: '7782641298', quantity: 1 },
  reason: { type: 'PRODUCT_DAMAGED_PARCEL_INTACT', description: ' Pęknięte ucho ' },
};

describe('Allegro claims as complaints (#4624 E4)', () => {
  it('should map a claim to a complaint keyed issue:, with the deadline and the remedy asked', () => {
    expect(toIncomingClaim(CLAIM)).toMatchObject({
      externalReturnId: 'issue:c-1',
      externalOrderId: 'order-1',
      rawStatus: 'CLAIM_SUBMITTED',
      isTerminalAtSource: false,
      complaint: { deadlineAt: '2027-01-04T22:59:59Z', deadlineEffect: 'deemed-accepted', customerWants: 'repair' },
      lines: [{ offerId: '7782641298', quantity: 1, reasonRaw: 'PRODUCT_DAMAGED_PARCEL_INTACT', buyerComment: 'Pęknięte ucho' }],
    });
  });

  it('should key each claim feed item by its status, so a new status syncs it again', async () => {
    const http = client();
    http.get.mockResolvedValue(ok({ issues: [CLAIM, { id: 'd-1', type: 'DISPUTE' }] }) as never);
    const items = await listAllegroClaimFeedItems(http);
    expect(items.map((i) => i.eventKey)).toEqual(['issue:c-1:CLAIM_SUBMITTED']);
  });

  it('should send the return answer as the matching message type', async () => {
    const http = client();
    http.post.mockResolvedValue(ok({}) as never);
    await answerAllegroClaimItemReturn(http, { externalReturnId: 'issue:c-1', itemReturn: 'not_required', message: 'Nie musi wracać' });
    expect(http.post).toHaveBeenCalledWith(
      '/sale/issues/c-1/message',
      { text: 'Nie musi wracać', type: 'RETURN_NOT_REQUIRED' },
      expect.anything(),
    );
  });

  it('should send a partial refund with its amount, and fall back to REJECTED_OTHER for an unknown reject reason', async () => {
    const http = client();
    http.post.mockResolvedValue(ok({}) as never);
    await decideAllegroClaim(http, {
      externalReturnId: 'issue:c-1',
      decision: 'partial_refund',
      message: 'Zwrot części',
      partialRefund: { amount: '20.00', currency: 'PLN' },
    });
    await decideAllegroClaim(http, { externalReturnId: 'issue:c-1', decision: 'reject', message: 'Nie', rejectReason: 'NOPE' });
    expect(http.post.mock.calls.map((c) => c[1])).toEqual([
      { status: 'ACCEPTED_PARTIAL_REFUND', message: 'Zwrot części', partialRefund: { amount: '20.00', currency: 'PLN' } },
      { status: 'REJECTED_OTHER', message: 'Nie' },
    ]);
  });

  it("should carry Allegro's own words when it refuses the decision", async () => {
    const http = client();
    http.post.mockRejectedValue(
      new AllegroApiException('bad', 422, undefined, undefined, [{ code: 'X', message: 'm', userMessage: 'Termin minął' }] as never) as never,
    );
    await expect(
      decideAllegroClaim(http, { externalReturnId: 'issue:c-1', decision: 'repair', message: 'ok' }),
    ).rejects.toEqual(new ComplaintRefusedByChannelError('Termin minął'));
  });
});
