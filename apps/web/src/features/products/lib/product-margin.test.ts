import { describe, expect, it } from 'vitest';
import { computeProductMargin, resolveProductMargin } from './product-margin';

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

describe('computeProductMargin with an empty rate', () => {
  it('should read an empty or blank rate as unknown, not 0%', () => {
    expect(computeProductMargin(100, '', 10)).toBeNull();
    expect(computeProductMargin(100, '   ', 10)).toBeNull();
  });
});

describe('resolveProductMargin', () => {
  const product = { price: 123, currency: 'PLN', taxRate: '23' };
  const cost = (netUnitCost: string | null, costCurrency: string | null = 'PLN') => ({ netUnitCost, costCurrency });

  it('should give the margin when every variant has the same cost in the price currency', () => {
    const margin = resolveProductMargin(product, [{}, {}], [cost('60'), cost('60.0000')]);
    expect(margin?.percent).toBe(40);
    expect(margin?.currency).toBe('PLN');
  });

  it('should fall back to the first variant rate and to the price currency for a cost without one', () => {
    const margin = resolveProductMargin({ ...product, taxRate: null }, [{ taxRate: '23' }], [cost('60', null)]);
    expect(margin?.percent).toBe(40);
  });

  it('should show nothing when a variant has no cost, the costs differ or the currency differs', () => {
    expect(resolveProductMargin(product, [{}, {}], [cost('60'), cost(null)])).toBeNull();
    expect(resolveProductMargin(product, [{}, {}], [cost('60'), cost('50')])).toBeNull();
    expect(resolveProductMargin(product, [{}], [cost('60', 'EUR')])).toBeNull();
    expect(resolveProductMargin(product, [], [])).toBeNull();
  });

  it('should take the cost currency when the product carries none', () => {
    expect(resolveProductMargin({ ...product, currency: null }, [{}], [cost('60', 'EUR')])?.currency).toBe('EUR');
  });

  it('should show nothing for an empty rate', () => {
    expect(resolveProductMargin({ ...product, taxRate: '' }, [{}], [cost('60')])).toBeNull();
  });
});
