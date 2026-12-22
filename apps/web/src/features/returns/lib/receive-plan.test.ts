import { describe, expect, it } from 'vitest';
import {
  groupReceivedUnits,
  planReceiveWrites,
  type ReceiveUnitDecision,
  DEFECT_VERDICT,
} from './receive-plan';

describe('planReceiveWrites', () => {
  it('should receive, then restock, one unit in new condition', () => {
    expect(
      planReceiveWrites([
        { lineId: 'l1', expected: 1, count: 1, verdict: { condition: 'new', fate: 'stock' } },
      ])
    ).toEqual([
      { kind: 'receive', lineId: 'l1', quantity: 1, condition: 'new' },
      { kind: 'dispose', lineId: 'l1', quantity: 1, disposition: 'restock' },
    ]);
  });

  it('should write nothing for a unit marked missing', () => {
    expect(
      planReceiveWrites([{ lineId: 'l1', expected: 1, count: 1, verdict: { missing: true } }])
    ).toEqual([]);
  });

  it('should announce extra units first and send the surplus back while the rest goes to stock', () => {
    expect(
      planReceiveWrites([
        {
          lineId: 'mug',
          expected: 2,
          count: 3,
          verdict: { condition: 'new', fate: 'stock' },
          surplus: 'back',
        },
      ])
    ).toEqual([
      { kind: 'advise-extra', lineId: 'mug', quantity: 1 },
      { kind: 'receive', lineId: 'mug', quantity: 3, condition: 'new' },
      { kind: 'dispose', lineId: 'mug', quantity: 2, disposition: 'restock' },
      { kind: 'set-aside', lineId: 'mug', quantity: 1, reason: 'send_back' },
    ]);
  });

  it('should restock the surplus too when the operator adds it to the return', () => {
    const writes = planReceiveWrites([
      {
        lineId: 'mug',
        expected: 2,
        count: 3,
        verdict: { condition: 'new', fate: 'stock' },
        surplus: 'add',
      },
    ]);
    expect(writes).toContainEqual({
      kind: 'dispose',
      lineId: 'mug',
      quantity: 3,
      disposition: 'restock',
    });
  });

  it('should receive each condition separately when units differ', () => {
    const writes = planReceiveWrites([
      {
        lineId: 'mug',
        expected: 2,
        count: 2,
        verdict: {},
        pieces: [
          { condition: 'new', fate: 'stock' },
          { condition: 'damaged', fate: 'repair' },
        ],
      },
    ]);
    expect(writes).toEqual([
      { kind: 'receive', lineId: 'mug', quantity: 1, condition: 'new' },
      { kind: 'receive', lineId: 'mug', quantity: 1, condition: 'damaged' },
      { kind: 'dispose', lineId: 'mug', quantity: 1, disposition: 'restock' },
      { kind: 'set-aside', lineId: 'mug', quantity: 1, reason: 'repair' },
    ]);
  });

  it('should receive only what was counted when fewer units arrived', () => {
    expect(
      groupReceivedUnits([
        { lineId: 'mug', expected: 2, count: 1, verdict: { condition: 'used', fate: 'hold' } },
      ])
    ).toEqual([{ lineId: 'mug', condition: 'used', shelf: 'hold', quantity: 1, surplus: 0 }]);
  });
});

describe('planReceiveWrites for a bundle line', () => {
  const component = (
    variantId: string,
    fate: 'stock' | 'dispose' | 'hold',
    missing = false
  ): ReceiveUnitDecision => ({
    lineId: `set:${variantId}`,
    bundle: { lineId: 'set', variantId, sets: 1 },
    expected: 1,
    count: missing ? 0 : 1,
    verdict: missing ? { missing: true } : { condition: 'new' as const, fate },
  });

  it('should receive the set once and restock only the components that came back', () => {
    expect(
      planReceiveWrites([
        component('a', 'stock'),
        component('b', 'stock'),
        component('c', 'stock', true),
      ])
    ).toEqual([
      { kind: 'receive', lineId: 'set', quantity: 1, condition: 'new' },
      {
        kind: 'dispose',
        lineId: 'set',
        quantity: 1,
        disposition: 'restock',
        returnedVariantIds: ['a', 'b'],
      },
    ]);
  });

  it('should restock the whole set without naming components when all came back to stock', () => {
    const writes = planReceiveWrites([component('a', 'stock'), component('b', 'stock')]);
    expect(writes[1]).toEqual({
      kind: 'dispose',
      lineId: 'set',
      quantity: 1,
      disposition: 'restock',
    });
  });

  it('should write nothing for a set none of whose components arrived', () => {
    expect(
      planReceiveWrites([component('a', 'stock', true), component('b', 'stock', true)])
    ).toEqual([]);
  });
});

describe('a complaint unit (#4624 E7)', () => {
  it('should hold a unit with a visible defect off stock as damaged, and send a service case to repair', () => {
    const decision = (defect: 'yes' | 'no' | 'service'): ReceiveUnitDecision => ({
      lineId: 'l1',
      expected: 1,
      count: 1,
      verdict: { defect, ...DEFECT_VERDICT[defect] },
    });

    expect(planReceiveWrites([decision('yes')])).toEqual([
      { kind: 'receive', lineId: 'l1', quantity: 1, condition: 'damaged' },
      { kind: 'set-aside', lineId: 'l1', quantity: 1, reason: 'hold' },
    ]);
    expect(planReceiveWrites([decision('no')])).toContainEqual({
      kind: 'set-aside',
      lineId: 'l1',
      quantity: 1,
      reason: 'hold',
    });
    expect(planReceiveWrites([decision('service')])).toContainEqual({
      kind: 'set-aside',
      lineId: 'l1',
      quantity: 1,
      reason: 'repair',
    });
    expect(planReceiveWrites([decision('no')]).some((w) => w.kind === 'dispose')).toBe(false);
  });
});
