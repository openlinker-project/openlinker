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

  it('should key each claim and discussion feed item by its status, reading each issue type once', async () => {
    const http = client();
    const dispute = { id: 'd-1', type: 'DISPUTE', currentState: { status: 'DISPUTE_ONGOING' } };
    http.get.mockImplementation((_url, options) =>
      Promise.resolve(
        ok({ issues: (options as { queryParams: { type: string } }).queryParams.type === 'CLAIM' ? [CLAIM] : [dispute] }),
      ) as never,
    );
    const items = await listAllegroClaimFeedItems(http);
    expect(items.map((i) => i.eventKey)).toEqual(['issue:c-1:CLAIM_SUBMITTED', 'issue:d-1:DISPUTE_ONGOING']);
  });

  it('should map a discussion to a return in dispute, with no complaint term', () => {
    const incoming = toIncomingClaim({ ...CLAIM, id: 'd-1', type: 'DISPUTE', currentState: { status: 'DISPUTE_ONGOING' } });
    expect(incoming).toMatchObject({ externalReturnId: 'issue:d-1', rawStatus: 'DISPUTE_ONGOING', isTerminalAtSource: false });
    expect(incoming.complaint).toBeUndefined();
    expect(toIncomingClaim({ ...CLAIM, type: 'DISPUTE', currentState: { status: 'DISPUTE_CLOSED' } }).isTerminalAtSource).toBe(true);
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
