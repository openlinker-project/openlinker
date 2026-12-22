import { describe, expect, it } from 'vitest';
import { makeReturnDetail, makeReturnLine } from '../testing/return-detail.fixtures';
import { deriveReturnNowCard } from './return-now-card';

const notArrived = makeReturnLine({ quantityReceived: 0, custodyState: 'in_transit', receivedAt: null });

describe('deriveReturnNowCard (#4624)', () => {
  it('should ask to settle once goods are in and money is still open', () => {
    expect(deriveReturnNowCard(makeReturnDetail())).toBe('settle');
  });

  it('should wait for the parcel while nothing has arrived', () => {
    expect(deriveReturnNowCard(makeReturnDetail({ lines: [notArrived] }))).toBe('awaiting-parcel');
  });

  it('should ask for approval first when the channel takes one and none was given', () => {
    const detail = makeReturnDetail({
      lines: [notArrived],
      authorizeAvailability: { supported: true, reason: null },
    });
    expect(deriveReturnNowCard(detail)).toBe('request');
    expect(deriveReturnNowCard({ ...detail, authorizedAt: '2026-01-02T00:00:00.000Z' })).toBe('awaiting-parcel');
  });

  it('should say the channel already refunded while the parcel is still due', () => {
    const detail = makeReturnDetail({ lines: [{ ...notArrived, moneyState: 'refunded' }] });
    expect(deriveReturnNowCard(detail)).toBe('channel-refunded');
  });

  it('should close a return whose goods are decided and money is back', () => {
    const detail = makeReturnDetail({
      lines: [makeReturnLine({ custodyState: 'disposed', moneyState: 'refunded', quantityRestocked: 5 })],
    });
    expect(deriveReturnNowCard(detail)).toBe('closed');
  });

  it('should never offer a second refund once one is recorded, even while the channel still processes it', () => {
    const detail = makeReturnDetail({
      lines: [makeReturnLine({ custodyState: 'disposed', moneyState: 'triggered', quantityRestocked: 5 })],
      refunds: [{ id: 'r1', amount: '79.80', currency: 'PLN', reason: 'withdrawal', note: null, recordedAt: '2026-12-21T00:00:00.000Z', executedBy: 'refund_executor' }],
    });
    expect(deriveReturnNowCard(detail)).toBe('closed');
  });

  it('should put a channel cancellation before everything when nothing came back', () => {
    const detail = makeReturnDetail({ lines: [notArrived], sourceCancelledAt: '2026-01-03T00:00:00.000Z' });
    expect(deriveReturnNowCard(detail)).toBe('cancelled');
  });

  it('should report a declined return as declined, not as waiting', () => {
    const detail = makeReturnDetail({ lines: [notArrived], declinedAt: '2026-01-03T00:00:00.000Z' });
    expect(deriveReturnNowCard(detail)).toBe('declined');
  });
});
