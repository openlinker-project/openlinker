import { describe, expect, it } from 'vitest';

import type { BenchWork } from '../api/bench-work.types';
import { findParcelsByCode, normaliseOrderCode } from './bench-open-by-scan';

function work(ref: string, over: Partial<BenchWork> = {}): BenchWork {
  return {
    workId: `w-${ref}`,
    version: 1,
    orderId: 'o',
    orderReference: ref,
    buyerName: null,
    dispatchByAt: null,
    parcelIndex: 1,
    parcelTotal: 1,
    lineCount: 1,
    items: [],
    unitsToVerify: 1,
    state: 'packable',
    holdReason: null,
    holdPlacedAt: null,
    expeditedAt: null,
    supportedActions: [],
    assignmentState: 'unassigned',
    claimable: true,
    completedAt: null,
    hasBuyerNote: false,
    buyerNoteAcknowledgedAt: null,
    ...over,
  };
}

describe('normaliseOrderCode (#4350)', () => {
  it.each([
    [' ol-123456 ', '123456'],
    ['ALLEGRO-77', '77'],
    ['erli-5', '5'],
    ['1234 5678', '12345678'],
  ])('should normalise %j to %j', (raw, expected) => {
    expect(normaliseOrderCode(raw)).toBe(expected);
  });
});

describe('findParcelsByCode (#4350)', () => {
  it('should find exactly one parcel by its order reference', () => {
    const result = findParcelsByCode([work('OL-123456789'), work('OL-1')], ' ol-123456789 ');
    expect(result.kind).toBe('one');
  });

  it('should report several when an order has more than one parcel', () => {
    const result = findParcelsByCode(
      [work('123456789', { workId: 'a' }), work('123456789', { workId: 'b', parcelIndex: 2 })],
      '123456789'
    );
    expect(result.kind).toBe('many');
  });

  it('should match a 6 to 12 digit prefix only when it narrows to several', () => {
    const works = [work('123456781'), work('123456782')];
    expect(findParcelsByCode(works, '123456').kind).toBe('many');
    expect(findParcelsByCode([work('123456781')], '123456').kind).toBe('none');
  });

  it('should not open held, finished or locked parcels', () => {
    expect(findParcelsByCode([work('9', { state: 'held' })], '9').kind).toBe('none');
    expect(findParcelsByCode([work('9', { claimable: false })], '9').kind).toBe('none');
    expect(findParcelsByCode([work('9', { completedAt: 'x' })], '9').kind).toBe('none');
  });

  it('should say the queue is empty when nothing is loaded', () => {
    expect(findParcelsByCode([], '123').kind).toBe('empty');
  });

  it('should never treat a tracking number as an order reference', () => {
    expect(findParcelsByCode([work('OL-1')], '602200000000027').kind).toBe('none');
  });
});
