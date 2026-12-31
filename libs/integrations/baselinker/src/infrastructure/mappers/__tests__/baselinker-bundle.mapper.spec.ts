import { MUG, SHIRT, SHIRT_BLACK } from '../../../__tests__/baselinker-test-data';
import type { BaselinkerProduct } from '../../../domain/types/baselinker-api.types';
import {
  baselinkerBundleComponentIds,
  isBaselinkerBundle,
  mapBaselinkerBundle,
} from '../baselinker-bundle.mapper';

const bundleOf = (bundleProducts: BaselinkerProduct['bundle_products']): BaselinkerProduct => ({
  ...MUG,
  is_bundle: true,
  bundle_products: bundleProducts,
});

const rows = new Map<string, BaselinkerProduct>([
  ['1', MUG],
  ['10', SHIRT],
  ['11', SHIRT_BLACK],
]);

describe('baselinker-bundle.mapper', () => {
  it('should express a product without variants by its synthetic variant and a variant under its product', () => {
    expect(mapBaselinkerBundle(bundleOf({ '1': 2, '11': '3' }), rows)).toEqual({
      kind: 'bundle',
      composition: {
        components: [
          { externalProductId: '1', externalVariantId: 'product:1', quantity: 2 },
          { externalProductId: '10', externalVariantId: '11', quantity: 3 },
        ],
      },
    });
  });

  it('should read an ordinary product as no bundle', () => {
    expect(mapBaselinkerBundle({ ...MUG, is_bundle: false }, rows)).toEqual({ kind: 'not-a-bundle' });
    expect(mapBaselinkerBundle(MUG, rows)).toEqual({ kind: 'not-a-bundle' });
    expect(isBaselinkerBundle(bundleOf([]))).toBe(false);
  });

  it('should refuse the whole bundle and name every component it cannot use', () => {
    const nested = { ...MUG, is_bundle: true, bundle_products: { '1': 1 } };
    const read = mapBaselinkerBundle(
      bundleOf({ '1': 1, '10': 1, '20': 1, '30': 1 }),
      new Map([...rows, ['30', nested]]),
    );

    expect(read).toEqual({
      kind: 'unreadable',
      componentIds: ['10', '20', '30'],
      detail:
        'component 10 is a product with variants, and Base names no variant; ' +
        'component 20 is not in the Base catalogue; component 30 is a bundle itself',
    });
  });

  it('should refuse a quantity that is not a positive whole number', () => {
    for (const quantity of [0, -1, 1.5, 'abc']) {
      const read = mapBaselinkerBundle(bundleOf({ '1': quantity }), rows);
      expect(read).toMatchObject({ kind: 'unreadable', componentIds: ['1'] });
    }
  });

  it('should list only Base ids to read', () => {
    expect(baselinkerBundleComponentIds(bundleOf({ '1': 1, x: 2, '11': 1 }))).toEqual(['1', '11']);
    expect(mapBaselinkerBundle(bundleOf({ x: 2 }), rows)).toMatchObject({
      kind: 'unreadable',
      componentIds: ['x'],
    });
  });
});
