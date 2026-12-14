import { readShoperBundleComposition } from '../shoper-bundle.mapper';
import type { ShoperProduct } from '../../../domain/types/shoper-api.types';

const product = (overrides: Partial<ShoperProduct>): ShoperProduct =>
  ({ product_id: '128', ...overrides }) as ShoperProduct;

describe('readShoperBundleComposition', () => {
  it('should read a native bundle from its children (live payload, shop 898736)', () => {
    const composition = readShoperBundleComposition(
      product({
        type: '1',
        children: [
          { product_id: '125', stock_id: '213', stock: '1' },
          { product_id: '115', stock_id: '203', stock: '2' },
        ],
      }),
    );

    expect(composition).toEqual({
      components: [
        { externalProductId: '125', externalVariantId: '213', quantity: 1 },
        { externalProductId: '115', externalVariantId: '203', quantity: 2 },
      ],
    });
  });

  it('should answer null for an ordinary product', () => {
    expect(readShoperBundleComposition(product({ type: '0', children: null }))).toBeNull();
    expect(readShoperBundleComposition(product({}))).toBeNull();
  });

  it('should refuse a bundle whose component it cannot read', () => {
    expect(() =>
      readShoperBundleComposition(
        product({ type: 1, children: [{ product_id: '125', stock_id: '', stock: '1' }] }),
      ),
    ).toThrow('unreadable component');
  });
});
