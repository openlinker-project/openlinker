import { mapBaselinkerTaxRate } from '../baselinker-tax-rate.mapper';

describe('mapBaselinkerTaxRate', () => {
  it.each([
    [23, '23'],
    ['8', '8'],
    [5.5, '5.5'],
    [0, '0'],
    [-1, 'zw'],
    [-0.02, 'np'],
    ['-0.03', 'oo'],
  ])('should read %p as %p', (raw, code) => {
    expect(mapBaselinkerTaxRate(raw)).toEqual({ kind: 'resolved', code, countryIso2: null });
  });

  it.each([undefined, null, '', 'VAT', -5, 101])('should not guess a rate from %p', (raw) => {
    expect(mapBaselinkerTaxRate(raw)).toMatchObject({ kind: 'unknown', reason: 'unreadable' });
  });
});
