import { formatShoperVariantId, parseShoperShopId } from '../shoper-variant-id.policy';

describe('Shoper variant id policy', () => {
  it('should name a variant by its product and stock row, so it never equals a bare product id', () => {
    expect(formatShoperVariantId('25', '25')).toBe('25:25');
  });

  it('should read a product id and a variant id back', () => {
    expect(parseShoperShopId('130')).toEqual({ productId: '130' });
    expect(parseShoperShopId('130:418')).toEqual({ productId: '130', stockId: '418' });
  });

  it.each([null, undefined, '', ' ', 'abc', '130:', ':418', '1:2:3', 'ol_product_1'])(
    'should read %p as no Shoper record',
    (raw) => {
      expect(parseShoperShopId(raw)).toBeNull();
    },
  );
});
