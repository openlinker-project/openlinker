import { describe, expect, it } from 'vitest';
import type { ReturnCounters, ReturnListItem } from '../api/returns.types';
import { daysLeft, deriveListDue, deriveListNext } from './return-list-row';

const NOW = new Date('2026-12-22T10:00:00.000Z');

function item(over: Partial<ReturnListItem> = {}, c: Partial<ReturnCounters> = {}): ReturnListItem {
  return {
    id: 'ol_return_1',
    sourceConnectionId: 'conn-1',
    externalReturnId: 'RET-1',
    internalOrderId: 'ol_order_1',
    externalOrderId: 'EXT-1',
    origin: 'source_ingested',
    bucket: 'attributed',
    rawStatus: null,
    openedAt: null,
    authorizedAt: '2026-12-20T00:00:00.000Z',
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    counters: {
      lineCount: 1,
      notReturnedLineCount: 0,
      quantityAdvised: 1,
      notReturnedQuantityAdvised: 0,
      quantityReceived: 0,
      quantityRestocked: 0,
      quantityScrapped: 0,
      ...c,
    },
    restockBlocked: null,
    ...over,
  };
}

const complaint = (decision: string | null, itemReturn: string | null = null) => ({
  deadlineAt: '2026-12-23T10:00:00.000Z',
  deadlineEffect: 'deemed-accepted',
  customerWants: 'exchange',
  itemReturn,
  itemReturnAt: null,
  decision,
  decisionAt: null,
  decisionMessage: null,
});

describe('deriveListNext', () => {
  it.each([
    ['an orphan is matched first', item({ internalOrderId: null }), 'match-order'],
    ['a refused restock outranks the rest', item({ restockBlocked: true }, { quantityReceived: 1 }), 'restock-blocked'],
    ['a request waits for acceptance', item({ authorizedAt: null, rawStatus: 'REQUESTED' }), 'accept-request'],
    ['a fresh complaint asks whether the item comes back', item({ kind: 'complaint', complaint: complaint(null) }), 'item-return'],
    ['a complaint of a channel without that question asks for the decision', item({ kind: 'complaint', complaint: { ...complaint(null), asksItemReturn: false } }), 'decide'],
    ['an answered complaint asks for the decision', item({ kind: 'complaint', complaint: complaint(null, 'not_required') }), 'decide'],
    ['units not yet put away finish the receiving', item({}, { quantityReceived: 2 }), 'finish-receiving'],
    [
      'arrived and unpaid is a refund',
      item({ summary: { number: 'R-1', product: null, more: 0, imageUrl: null, amount: 10, currency: 'PLN', buyer: null, refundDueAt: '2026-12-30T00:00:00.000Z' } }, { quantityReceived: 1, quantityRestocked: 1 }),
      'refund',
    ],
    ['nothing arrived yet', item(), 'await-parcel'],
    ['a channel-cancelled return with nothing here', item({ sourceCancelledAt: '2026-12-21T00:00:00.000Z' }), 'cancelled'],
  ])('%s', (_name, row, kind) => {
    expect(deriveListNext(row).kind).toBe(kind);
  });

  it('should count the units still to put away', () => {
    expect(deriveListNext(item({}, { quantityReceived: 3, quantityRestocked: 1 }))).toMatchObject({ count: 2 });
  });
});

describe('deriveListDue', () => {
  it('should give an open complaint its deadline and what happens after it', () => {
    expect(deriveListDue(item({ kind: 'complaint', complaint: complaint(null) }), NOW)).toEqual({
      at: '2026-12-23T10:00:00.000Z',
      tone: 'urgent',
      after: 'deemed-accepted',
    });
  });

  it('should give a return its refund date and no consequence', () => {
    const row = item({ summary: { number: 'R-1', product: null, more: 0, imageUrl: null, amount: 10, currency: 'PLN', buyer: null, refundDueAt: '2027-01-02T10:00:00.000Z' } });
    expect(deriveListDue(row, NOW)).toEqual({ at: '2027-01-02T10:00:00.000Z', tone: 'normal', after: null });
  });

  it('should have no date for a decided complaint', () => {
    expect(deriveListDue(item({ kind: 'complaint', complaint: complaint('reject') }), NOW)).toBeNull();
  });

  it('should round the days left up', () => {
    expect(daysLeft('2026-12-24T09:00:00.000Z', NOW)).toBe(2);
  });
});
