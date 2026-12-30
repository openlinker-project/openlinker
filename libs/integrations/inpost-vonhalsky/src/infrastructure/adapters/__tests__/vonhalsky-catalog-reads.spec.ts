/**
 * InPost Von Halsky categories and product hints - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import type { CachePort } from '@openlinker/shared';

import { EAN } from '../../../__tests__/vonhalsky-listing.fixture';
import { ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyApiException } from '../../../domain/exceptions/vonhalsky-api.exception';
import type { IVonHalskyHttpClient } from '../../http/vonhalsky-http-client.interface';
import { VonHalskyCategoryCatalog } from '../vonhalsky-category-catalog';
import { VonHalskyProductHints } from '../vonhalsky-product-hints';

const TREE = [
  { id: 'home', name: 'Dom', leaf: false, children: [{ id: 'lamps', name: 'Lampy', leaf: true }] },
];

describe('VonHalskyCategoryCatalog', () => {
  let get: jest.Mock;
  let client: IVonHalskyHttpClient;

  beforeEach(() => {
    get = jest.fn().mockResolvedValue(TREE);
    client = { get } as unknown as IVonHalskyHttpClient;
  });

  it('should answer the whole taxonomy sync with one call', async () => {
    const catalog = new VonHalskyCategoryCatalog(client, 'stage');
    expect(await catalog.listChildren(null)).toMatchObject([{ id: 'home' }]);
    expect(await catalog.listChildren('home')).toMatchObject([{ id: 'lamps', leaf: true }]);
    expect(await catalog.readPath('lamps')).toEqual([
      { id: 'home', name: 'Dom' },
      { id: 'lamps', name: 'Lampy' },
    ]);
    expect(await catalog.readPath('unknown')).toEqual([]);
    expect(get.mock.calls).toEqual([['/v1/categories', { depth: 4 }]]);
  });

  it('should ask again after a failure', async () => {
    get.mockRejectedValueOnce(new Error('timeout'));
    const catalog = new VonHalskyCategoryCatalog(client, 'stage');
    await expect(catalog.listChildren(null)).rejects.toThrow('timeout');
    expect(await catalog.listChildren(null)).toHaveLength(1);
  });

  it('should keep the attributes in the cache of its own environment', async () => {
    get.mockResolvedValue([]);
    const stored = new Map<string, unknown>();
    const cache = {
      get: jest.fn((key: string) => Promise.resolve(stored.get(key) ?? null)),
      set: jest.fn((key: string, value: unknown) => Promise.resolve(void stored.set(key, value))),
    } as unknown as CachePort;
    await new VonHalskyCategoryCatalog(client, 'stage', cache).readParameters('lamps');
    await new VonHalskyCategoryCatalog(client, 'stage', cache).readParameters('lamps');
    expect(get).toHaveBeenCalledTimes(1);
    await new VonHalskyCategoryCatalog(client, 'production', cache).readParameters('lamps');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('should work without the cache when the cache fails', async () => {
    get.mockResolvedValue([]);
    const cache = {
      get: jest.fn().mockRejectedValue(new Error('redis is down')),
      set: jest.fn().mockRejectedValue(new Error('redis is down')),
    } as unknown as CachePort;
    expect(await new VonHalskyCategoryCatalog(client, 'stage', cache).readParameters('lamps')).toHaveLength(2);
  });
});

describe('VonHalskyProductHints', () => {
  let get: jest.Mock;
  let hints: VonHalskyProductHints;
  const row = (productId: string, categoryId: string, ean = EAN): unknown => ({
    product: { productId, name: `Lampa ${productId}`, ean, categoryId, brand: 'Acme', attributes: [{ id: 'color', values: ['red'] }] },
  });

  beforeEach(() => {
    get = jest.fn();
    hints = new VonHalskyProductHints('connection-1', ORGANIZATION_ID, {
      get,
    } as unknown as IVonHalskyHttpClient);
  });

  it('should match a category by EAN, ask once per EAN, and name no product card', async () => {
    get.mockResolvedValue({ data: [row('a', 'lamps'), row('b', 'lamps'), row('c', 'sport', '5901234123457')] });
    const result = await hints.matchCategories({
      items: [
        { variantId: 'v1', ean: EAN },
        { variantId: 'v2', ean: ` ${EAN} ` },
        { variantId: 'v3', ean: null },
      ],
    });
    const matched = { kind: 'matched', allegroCategoryId: 'lamps', productCardId: '' };
    expect(Object.fromEntries(result)).toEqual({ v1: matched, v2: matched, v3: { kind: 'no-ean' } });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('should let the operator choose between two categories', async () => {
    get.mockResolvedValue({ data: [row('a', 'lamps'), row('b', 'home')] });
    const result = await hints.matchCategories({ items: [{ variantId: 'v1', ean: EAN }] });
    expect(result.get('v1')).toMatchObject({
      kind: 'multi-match',
      candidates: [{ allegroCategoryId: 'lamps' }, { allegroCategoryId: 'home' }],
    });
  });

  it('should tell an unknown EAN from a failed lookup', async () => {
    get.mockRejectedValueOnce(new VonHalskyApiException(404, 'not found'));
    expect((await hints.matchCategories({ items: [{ variantId: 'v1', ean: EAN }] })).get('v1')).toEqual({
      kind: 'no-match',
    });
    get.mockRejectedValueOnce(new Error('timeout'));
    expect((await hints.matchCategories({ items: [{ variantId: 'v1', ean: EAN }] })).get('v1')).toEqual({
      kind: 'unavailable',
    });
  });

  it('should read a product again by the id that it gave out', async () => {
    get.mockResolvedValue({ data: [row('a', 'lamps')] });
    const found = await hints.findProducts(EAN);
    expect(found).toMatchObject({ kind: 'unique', product: { id: `${EAN}:a` } });
    expect(await hints.getProduct(`${EAN}:a`)).toMatchObject({
      parameters: [
        { parameterId: 'product.brand', valueStrings: ['Acme'] },
        { parameterId: 'color', valueStrings: ['red'] },
      ],
    });
    await expect(hints.getProduct(`${EAN}:other`)).rejects.toMatchObject({
      name: 'CatalogProductNotFoundException',
    });
  });
});
