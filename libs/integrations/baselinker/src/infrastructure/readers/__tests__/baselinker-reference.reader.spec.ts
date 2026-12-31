import type { CachePort } from '@openlinker/shared';

import { CATEGORIES, TOKEN, fakeBase, type FakeBase } from '../../../__tests__/baselinker-test-data';
import { BaselinkerHttpClient } from '../../http/baselinker-http-client';
import { BaselinkerReferenceReader } from '../baselinker-reference.reader';

function memoryCache(): jest.Mocked<CachePort> {
  const store = new Map<string, unknown>();
  return {
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: unknown) => {
      store.set(key, value);
      return Promise.resolve();
    }),
    delete: jest.fn(),
  } as unknown as jest.Mocked<CachePort>;
}

function reader(base: FakeBase, cache?: CachePort): BaselinkerReferenceReader {
  return new BaselinkerReferenceReader(new BaselinkerHttpClient(TOKEN, base.fetch), 307, 'prefix', cache);
}

describe('BaselinkerReferenceReader', () => {
  it('should read a table once per instance and once per cache lifetime', async () => {
    const base = fakeBase({ getInventoryCategories: { categories: CATEGORIES } });
    const cache = memoryCache();
    const first = reader(base, cache);

    await Promise.all([first.all('categories'), first.all('categories')]);
    const category = await reader(base, cache).find('categories', '204');

    expect(category?.name).toBe('Koszulki');
    expect(base.methods()).toEqual(['getInventoryCategories']);
  });

  it('should refresh a cached table once when it does not hold the id', async () => {
    let categories = CATEGORIES;
    const base = fakeBase({ getInventoryCategories: () => ({ categories }) });
    const cache = memoryCache();
    await reader(base, cache).all('categories');
    categories = [...CATEGORIES, { category_id: 9, name: 'Nowa', parent_id: 0 }];
    const second = reader(base, cache);

    expect((await second.find('categories', '9'))?.name).toBe('Nowa');
    expect(await second.find('categories', '404')).toBeUndefined();
    expect(base.methods()).toHaveLength(2);
  });

  it('should work without a cache and with one that fails', async () => {
    const base = fakeBase({ getInventoryManufacturers: { manufacturers: [{ manufacturer_id: 1, name: 'A' }] } });
    const broken = memoryCache();
    broken.get.mockRejectedValue(new Error('redis down'));
    broken.set.mockRejectedValue(new Error('redis down'));

    expect((await reader(base).find('manufacturers', '1'))?.name).toBe('A');
    expect((await reader(base, broken).find('manufacturers', '1'))?.name).toBe('A');
  });

  it('should ask again after a failed read', async () => {
    let fail = true;
    const base = fakeBase({
      getInventoryPriceGroups: () =>
        fail ? { status: 'ERROR', error_code: 'X' } : { price_groups: [{ price_group_id: 1, name: 'A' }] },
    });
    const references = reader(base);

    await expect(references.all('priceGroups')).rejects.toThrow('getInventoryPriceGroups');
    fail = false;
    expect((await references.all('priceGroups')).size).toBe(1);
  });
});
