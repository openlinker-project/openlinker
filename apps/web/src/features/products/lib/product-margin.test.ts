import { describe, expect, it } from 'vitest';
import { computeProductMargin } from './product-margin';

describe('computeProductMargin', () => {
  it('should take the cost off the net price when the VAT rate is known', () => {
    // 123 gross at 23% is 100 net; 60 cost leaves 40, i.e. 40% of net.
    const margin = computeProductMargin(123, '23', 60);
    expect(margin?.amount).toBeCloseTo(40, 6);
    expect(margin?.percent).toBe(40);
  });

  it('should report a negative margin when the cost exceeds the net price', () => {
    const margin = computeProductMargin(108, 8, 110);
    expect(margin?.amount).toBeCloseTo(-10, 6);
    expect(margin?.percent).toBe(-10);
  });

  it('should treat a 0% rate as gross equals net', () => {
    expect(computeProductMargin(50, '0', 20)).toEqual({ amount: 30, percent: 60 });
  });

  it('should return null when the price, rate or cost is missing', () => {
    expect(computeProductMargin(null, '23', 10)).toBeNull();
    expect(computeProductMargin(100, null, 10)).toBeNull();
    expect(computeProductMargin(100, '23', null)).toBeNull();
  });

  it('should return null for a rate that is not a number or a non-positive price', () => {
    expect(computeProductMargin(100, 'zw', 10)).toBeNull();
    expect(computeProductMargin(0, '23', 10)).toBeNull();
  });
});
