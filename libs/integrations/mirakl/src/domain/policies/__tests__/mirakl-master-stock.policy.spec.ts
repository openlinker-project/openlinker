/**
 * Mirakl Master Stock Policy: unit tests (#4284)
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import {
  accumulateMiraklStockDelta,
  computeMiraklStockTarget,
  encodeMiraklStockQueueValue,
  readMiraklOfferQuantity,
  readMiraklStockQueueValue,
  resolveMiraklCurrentStock,
} from '../mirakl-master-stock.policy';

describe('resolveMiraklCurrentStock', () => {
  it('should read OF21 when nothing is queued', () => {
    expect(resolveMiraklCurrentStock(10, null)).toBe(10);
  });

  it('should add the delta still waiting to be sent to the fresh OF21 number', () => {
    const pending = { status: 'pending' as const, value: encodeMiraklStockQueueValue(9, -1) };
    expect(resolveMiraklCurrentStock(7, pending)).toBe(6);
  });

  it('should keep overlaying the queued target for a sent write not yet settled', () => {
    const submitted = { status: 'submitted' as const, value: encodeMiraklStockQueueValue(6, -4) };
    expect(resolveMiraklCurrentStock(10, submitted)).toBe(6);
  });

  it('should read a queued absolute target from before deltas were kept', () => {
    expect(resolveMiraklCurrentStock(10, { status: 'pending', value: '7' })).toBe(7);
  });

  it('should read OF21 once the write is settled, either way', () => {
    expect(resolveMiraklCurrentStock(9, { status: 'applied', value: '7' })).toBe(9);
    expect(resolveMiraklCurrentStock(9, { status: 'failed', value: '7' })).toBe(9);
  });

  it('should read OF21 when the queued value is not a quantity', () => {
    expect(resolveMiraklCurrentStock(9, { status: 'pending', value: 'abc' })).toBe(9);
  });
});

describe('accumulateMiraklStockDelta', () => {
  it('should start from the new delta when nothing is waiting', () => {
    expect(accumulateMiraklStockDelta(10, null, -1)).toBe(-1);
  });

  it('should sum the deltas not yet sent', () => {
    const pending = { status: 'pending' as const, value: encodeMiraklStockQueueValue(9, -1) };
    expect(accumulateMiraklStockDelta(8, pending, -1)).toBe(-2);
  });

  it('should also sum a sent write not yet settled, not just a pending one', () => {
    const submitted = { status: 'submitted' as const, value: encodeMiraklStockQueueValue(8, -2) };
    expect(accumulateMiraklStockDelta(10, submitted, -1)).toBe(-3);
  });

  it('should turn a queued absolute target into the delta it implies against the fresh number', () => {
    expect(accumulateMiraklStockDelta(10, { status: 'pending', value: '7' }, 2)).toBe(-1);
  });
});

describe('mirakl stock queue value', () => {
  it('should round-trip the target and the delta', () => {
    expect(readMiraklStockQueueValue(encodeMiraklStockQueueValue(6, -4))).toEqual({
      target: 6,
      delta: -4,
    });
  });

  it('should read a plain quantity as a target with no delta', () => {
    expect(readMiraklStockQueueValue('7')).toEqual({ target: 7, delta: null });
  });

  it('should read nonsense as nothing', () => {
    expect(readMiraklStockQueueValue('abc')).toBeNull();
    expect(readMiraklStockQueueValue('{"target":-1,"delta":1}')).toBeNull();
  });
});

describe('computeMiraklStockTarget', () => {
  it('should add the delta', () => {
    expect(computeMiraklStockTarget(10, -3)).toEqual({ target: 7, clamped: false });
    expect(computeMiraklStockTarget(10, 2)).toEqual({ target: 12, clamped: false });
  });

  it('should clamp at zero and say so', () => {
    expect(computeMiraklStockTarget(2, -5)).toEqual({ target: 0, clamped: true });
  });
});

describe('readMiraklOfferQuantity', () => {
  it('should read a missing or invalid quantity as zero', () => {
    expect(readMiraklOfferQuantity(undefined)).toBe(0);
    expect(readMiraklOfferQuantity(Number.NaN)).toBe(0);
    expect(readMiraklOfferQuantity(-1)).toBe(0);
    expect(readMiraklOfferQuantity(4)).toBe(4);
  });
});
