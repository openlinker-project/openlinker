/**
 * Mirakl Catalogue: unit tests
 *
 * Shapes follow Empik staging (SPIKE-4268): H11 without `max_level` returns
 * the whole category tree as a flat list.
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters
 */
import { MiraklApiException } from '../../../domain/exceptions/mirakl-api.exception';
import { empikOperatorProfile } from '../../../operators/empik.profile';
import type { IMiraklHttpClient } from '../../http/mirakl-http-client.interface';
import type { MiraklRequestOptions } from '../../http/mirakl-http-client.types';
import {
  MAX_DICTIONARY_VALUES,
  MiraklCatalog,
  clearMiraklValueListCaches,
} from '../mirakl-catalog';

beforeEach(() => {
  clearMiraklValueListCaches();
});

function catalog(get: jest.Mock): MiraklCatalog {
  return new MiraklCatalog('conn-1', { get } as unknown as IMiraklHttpClient);
}

describe('MiraklCatalog.fetchCategories', () => {
  const tree = {
    status: 200,
    data: {
      hierarchies: [
        { code: '8', label: 'Książki', level: 1, parent_code: '' },
        { code: '8-853', label: 'Literatura', level: 2, parent_code: '8' },
        { code: '8-853-1', label: 'Młodzieżowa', level: 3, parent_code: '8-853' },
        { code: '8-900', label: 'Inne', level: 2, parent_code: '8' },
        { code: '11', label: ' ', level: 1 },
        { label: 'No code', level: 1, parent_code: '' },
      ],
    },
  };

  it('should return the children of a node, a child with no children read as a leaf', async () => {
    const get = jest.fn().mockResolvedValue(tree);

    expect(await catalog(get).fetchCategories('8')).toEqual([
      { id: '8-853', name: 'Literatura', parentId: '8', leaf: false },
      { id: '8-900', name: 'Inne', parentId: '8', leaf: true },
    ]);
  });

  it('should return the roots, named by code when the label is blank', async () => {
    const get = jest.fn().mockResolvedValue(tree);

    expect(await catalog(get).fetchCategories()).toEqual([
      { id: '8', name: 'Książki', parentId: null, leaf: false },
      { id: '11', name: '11', parentId: null, leaf: true },
    ]);
  });

  it('should walk the whole tree with one H11 request (#4635)', async () => {
    const get = jest.fn().mockResolvedValue(tree);
    const subject = catalog(get);

    const seen: string[] = [];
    const walk = async (parentId?: string): Promise<void> => {
      for (const category of await subject.fetchCategories(parentId)) {
        seen.push(category.id);
        if (!category.leaf) await walk(category.id);
      }
    };
    await walk();

    expect(seen).toEqual(['8', '8-853', '8-853-1', '8-900', '11']);
    expect(get).toHaveBeenCalledTimes(1);
    const [path, options] = get.mock.calls[0] as [string, MiraklRequestOptions];
    expect(path).toBe('/api/hierarchies');
    // Either parameter would cut the tree and bring a request per node back.
    expect(options.queryParams).toBeUndefined();
  });

  it('should return no children for a node the tree no longer has', async () => {
    const get = jest.fn().mockResolvedValue(tree);

    expect(await catalog(get).fetchCategories('gone')).toEqual([]);
  });

  it('should read the tree again after a failed read', async () => {
    const get = jest.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(tree);
    const subject = catalog(get);

    await expect(subject.fetchCategories()).rejects.toThrow('timeout');
    expect(await subject.fetchCategories()).toHaveLength(2);
  });
});

describe('MiraklCatalog.fetchCategoryParameters', () => {
  it('should map PM11 attributes and read each value list once', async () => {
    const get = jest.fn((path: string, options?: MiraklRequestOptions) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [
              { code: '650', label: 'Zestaw', type: 'LIST', values_list: 'TAK_NIE' },
              { code: 'X', label: 'Inne', type: 'LIST', values_list: 'TAK_NIE' },
              { code: '2039', label: 'Liczba sztuk', type: 'INTEGER' },
            ],
          },
        });
      }
      return Promise.resolve({
        status: 200,
        data: {
          values_lists: [
            { code: options?.queryParams?.code, values: [{ code: 'Y', label: 'Tak' }] },
          ],
        },
      });
    });

    const parameters = await catalog(get).fetchCategoryParameters({ categoryId: '8-853-1' });

    expect(parameters.map((parameter) => [parameter.id, parameter.type])).toEqual([
      ['650', 'dictionary'],
      ['X', 'dictionary'],
      ['2039', 'integer'],
    ]);
    expect(get.mock.calls.filter(([path]) => path === '/api/values_lists')).toHaveLength(1);
  });

  it('should leave out what OpenLinker fills but offer the pack quantity (#4631)', async () => {
    const get = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        attributes: [
          { code: 'PELNY_TYTUL', label: 'Tytuł', type: 'TEXT' },
          { code: '650', label: 'Zestaw', type: 'TEXT' },
          { code: '2039', label: 'Liczba sztuk w opakowaniu', type: 'INTEGER' },
        ],
      },
    });
    const reader = new MiraklCatalog(
      'conn-1',
      { get } as unknown as IMiraklHttpClient,
      empikOperatorProfile.cardAttributes
    );

    const parameters = await reader.fetchCategoryParameters({ categoryId: '13-34-22-1' });

    expect(parameters.map((parameter) => parameter.id)).toEqual(['2039']);
  });

  it('should offer an attribute whose list is too long to send as a value search', async () => {
    const huge = Array.from({ length: MAX_DICTIONARY_VALUES + 1 }, (_, i) => ({
      code: `P${i}`,
      label: `Publisher ${i}`,
    }));
    const get = jest.fn((path: string, options?: MiraklRequestOptions) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [
              { code: '800', label: 'Wydawca', type: 'LIST', values_list: '800' },
              { code: 'VAT_VALUE', label: 'Stawka VAT', type: 'LIST', values_list: 'VAT' },
            ],
          },
        });
      }
      const code = options?.queryParams?.code;
      return Promise.resolve({
        status: 200,
        data: {
          values_lists: [{ code, values: code === '800' ? huge : [{ code: '6', label: '5%' }] }],
        },
      });
    });

    const parameters = await catalog(get).fetchCategoryParameters({ categoryId: '8-853-1' });

    const publisher = parameters.find((parameter) => parameter.id === '800');
    expect(publisher).toMatchObject({ type: 'string', valueSearch: true });
    expect(publisher).not.toHaveProperty('dictionary');
    expect(parameters.find((parameter) => parameter.id === 'VAT_VALUE')).toMatchObject({
      type: 'dictionary',
      dictionary: [{ id: '6', value: '5%' }],
    });
  });

  it('should read a long list whole when a card needs the value of that attribute', async () => {
    const huge = Array.from({ length: MAX_DICTIONARY_VALUES + 1 }, (_, i) => ({
      code: `P${i}`,
      label: `Publisher ${i}`,
    }));
    const get = jest.fn((path: string, options?: MiraklRequestOptions) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [
              { code: '800', label: 'Wydawca', type: 'LIST', values_list: 'PUB' },
              { code: '801', label: 'Autor', type: 'LIST', values_list: 'AUT' },
            ],
          },
        });
      }
      const code = options?.queryParams?.code;
      return Promise.resolve({ status: 200, data: { values_lists: [{ code, values: huge }] } });
    });

    const attributes = await catalog(get).readCardAttributes('8-853-1', new Set(['800']));

    expect(attributes.find((attribute) => attribute.id === '800')).toMatchObject({
      type: 'dictionary',
    });
    expect(attributes.find((attribute) => attribute.id === '800')?.dictionary).toHaveLength(
      MAX_DICTIONARY_VALUES + 1
    );
    expect(attributes.find((attribute) => attribute.id === '801')).toMatchObject({
      type: 'string',
    });
  });

  it('should raise the body ceiling only for a list a card reads in full', async () => {
    const get = jest.fn((path: string, options?: MiraklRequestOptions) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [
              { code: '800', label: 'Wydawca', type: 'LIST', values_list: 'PUB' },
              { code: '801', label: 'Autor', type: 'LIST', values_list: 'AUT' },
            ],
          },
        });
      }
      const code = options?.queryParams?.code;
      return Promise.resolve({ status: 200, data: { values_lists: [{ code, values: [] }] } });
    });

    await catalog(get).readCardAttributes('8-853-1', new Set(['800']));

    const optionsFor = (code: string): MiraklRequestOptions | undefined =>
      get.mock.calls.find(([, options]) => options?.queryParams?.code === code)?.[1];
    expect(optionsFor('PUB')?.maxResponseBytes).toBeGreaterThan(8 * 1024 * 1024);
    expect(optionsFor('AUT')?.maxResponseBytes).toBeUndefined();
  });

  it('should offer an attribute as free text when its (capped) value list read fails', async () => {
    const get = jest.fn((path: string) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [{ code: '800', label: 'Wydawca', type: 'LIST', values_list: 'PUB' }],
          },
        });
      }
      return Promise.reject(new MiraklApiException('down', 500));
    });

    const parameters = await catalog(get).fetchCategoryParameters({ categoryId: '8-853-1' });

    expect(parameters.find((parameter) => parameter.id === '800')).toMatchObject({
      type: 'string',
    });
  });

  it('should throw, not fall back to free text, when a card needs the uncapped list and the read fails (bug 2)', async () => {
    const get = jest.fn((path: string) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [{ code: '800', label: 'Wydawca', type: 'LIST', values_list: 'PUB' }],
          },
        });
      }
      return Promise.reject(new MiraklApiException('down', 500));
    });

    // Swallowing the error here would send the operator's typed label as raw
    // text where Mirakl expects a list code; the caller must fail the create.
    await expect(
      catalog(get).readCardAttributes('8-853-1', new Set(['800']))
    ).rejects.toBeInstanceOf(MiraklApiException);
  });

  it('should read several value lists at once rather than one after another', async () => {
    let inFlight = 0;
    let peak = 0;
    const get = jest.fn(async (path: string, options?: MiraklRequestOptions) => {
      if (path === '/api/products/attributes') {
        return {
          status: 200,
          data: {
            attributes: ['A', 'B', 'C', 'D', 'E'].map((code) => ({
              code,
              type: 'LIST',
              values_list: code,
            })),
          },
        };
      }
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return {
        status: 200,
        data: { values_lists: [{ code: options?.queryParams?.code, values: [{ code: '1' }] }] },
      };
    });

    await catalog(get).fetchCategoryParameters({ categoryId: '8-853-1' });

    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });
});

describe('MiraklCatalog.fetchCategoryParameters duplicates', () => {
  it('should merge an attribute PM11 lists per hierarchy level into one, required if any level is', async () => {
    const get = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        attributes: [
          {
            code: 'PELNY_TYTUL',
            label: 'Tytuł',
            type: 'TEXT',
            hierarchy_code: '',
            required: false,
          },
          {
            code: 'PELNY_TYTUL',
            label: 'Tytuł',
            type: 'TEXT',
            hierarchy_code: '8',
            required: true,
          },
        ],
      },
    });

    const parameters = await catalog(get).fetchCategoryParameters({ categoryId: '8-853-1' });

    expect(parameters).toEqual([expect.objectContaining({ id: 'PELNY_TYTUL', required: true })]);
  });
});

describe('MiraklCatalog.matchCategoryByBarcode', () => {
  function cardsFor(products: readonly Record<string, string>[]): jest.Mock {
    return jest.fn(() => Promise.resolve({ status: 200, data: { products } }));
  }

  it('should answer the category of the one card the EAN points to', async () => {
    const get = cardsFor([
      { product_id: '9788324040629', product_sku: '1113225289', category_code: '8-870-1' },
    ]);

    await expect(catalog(get).matchCategoryByBarcode(' 9788324040629 ')).resolves.toBe('8-870-1');
    expect(get).toHaveBeenCalledWith('/api/products', {
      queryParams: { product_references: 'EAN|9788324040629' },
    });
  });

  it('should answer null for no card, several cards or a blank barcode', async () => {
    await expect(catalog(cardsFor([])).matchCategoryByBarcode('5900000000000')).resolves.toBeNull();
    await expect(
      catalog(
        cardsFor([
          { product_id: '5900000000000', product_sku: 'A', category_code: '1' },
          { product_id: '5900000000000', product_sku: 'B', category_code: '2' },
        ])
      ).matchCategoryByBarcode('5900000000000')
    ).resolves.toBeNull();
    const get = cardsFor([]);
    await expect(catalog(get).matchCategoryByBarcode('  ')).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('should answer null, never throw, when the lookup fails', async () => {
    const get = jest.fn(() => Promise.reject(new MiraklApiException('boom', 500)));

    await expect(catalog(get).matchCategoryByBarcode('5900000000000')).resolves.toBeNull();
  });
});

describe('MiraklCatalog.resolveCategoriesForBatchByEan', () => {
  it('should match one card, flag several, and answer no-ean and no-match', async () => {
    const get = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        products: [
          { product_id: '111', product_sku: 'C1', category_code: '8-853-1', product_title: 'A' },
          { product_id: '222', product_sku: 'C2', category_code: '8-1', product_title: 'B' },
          { product_id: '222', product_sku: 'C3', category_code: '8-2', product_title: 'C' },
        ],
      },
    });

    const result = await catalog(get).resolveCategoriesForBatchByEan({
      items: [
        { variantId: 'v1', ean: '111' },
        { variantId: 'v2', ean: '222' },
        { variantId: 'v3', ean: '333' },
        { variantId: 'v4', ean: null },
      ],
    });

    expect(get).toHaveBeenCalledWith('/api/products', {
      queryParams: { product_references: 'EAN|111,EAN|222,EAN|333' },
    });
    expect(result.get('v1')).toEqual({
      kind: 'matched',
      allegroCategoryId: '8-853-1',
      productCardId: 'C1',
    });
    expect(result.get('v2')).toMatchObject({ kind: 'multi-match' });
    expect(result.get('v3')).toEqual({ kind: 'no-match' });
    expect(result.get('v4')).toEqual({ kind: 'no-ean' });
  });

  it('should answer no-match, never throw, when the lookup fails', async () => {
    const get = jest.fn().mockRejectedValue(new MiraklApiException('down', 500));

    const result = await catalog(get).resolveCategoriesForBatchByEan({
      items: [{ variantId: 'v1', ean: '111' }],
    });

    expect(result.get('v1')).toEqual({ kind: 'no-match' });
  });

  it('should throw from readCards when the lookup fails, so an offer create can retry', async () => {
    const get = jest.fn().mockRejectedValue(new MiraklApiException('down', 500));

    await expect(catalog(get).readCards(['111'])).rejects.toBeInstanceOf(MiraklApiException);
  });

  it('should read cards 100 EANs per request and merge the answers', async () => {
    const eans = Array.from({ length: 150 }, (_, index) => String(5900000000000 + index));
    const get = jest.fn((_path: string, options?: MiraklRequestOptions) => {
      const references = String(options?.queryParams?.product_references ?? '').split(',');
      return Promise.resolve({
        status: 200,
        data: { products: references.map((ref) => ({ product_id: ref.replace('EAN|', '') })) },
      });
    });

    const cards = await catalog(get).readCards(eans);

    expect(get).toHaveBeenCalledTimes(2);
    for (const [, options] of get.mock.calls) {
      const references = String(options?.queryParams?.product_references).split(',');
      expect(references.length).toBeLessThanOrEqual(100);
    }
    expect(cards.size).toBe(150);
  });
});

describe('MiraklCatalog.searchParameterValues', () => {
  const producers = [
    ...Array.from({ length: MAX_DICTIONARY_VALUES }, (_, i) => ({
      code: `P${i}`,
      label: `Producent ${i}`,
    })),
    { code: 'AAADSZ', label: 'Bosch' },
    { code: 'LODZ', label: 'Fabryka Łódź' },
  ];

  function searchHttp(): jest.Mock {
    return jest.fn((path: string, options?: MiraklRequestOptions) => {
      if (path === '/api/products/attributes') {
        return Promise.resolve({
          status: 200,
          data: {
            attributes: [
              { code: '600', label: 'Producent', type: 'LIST', values_list: '2011' },
              { code: 'T', label: 'Opis', type: 'TEXT' },
            ],
          },
        });
      }
      const code = options?.queryParams?.code;
      return Promise.resolve({
        status: 200,
        data: { values_lists: [{ code, values: code === '2011' ? producers : [] }] },
      });
    });
  }

  it('should return the entries whose label contains the query, ignoring case and diacritics', async () => {
    const get = searchHttp();

    const found = await catalog(get).searchParameterValues({
      categoryId: '21-20',
      parameterId: '600',
      query: 'lodz',
      limit: 10,
    });

    expect(found).toEqual([{ id: 'LODZ', value: 'Fabryka Łódź' }]);
  });

  it('should read the list once and answer later searches from the cache', async () => {
    const get = searchHttp();

    await catalog(get).fetchCategoryParameters({ categoryId: '21-20' });
    const found = await catalog(get).searchParameterValues({
      categoryId: '21-20',
      parameterId: '600',
      query: 'bosch',
      limit: 10,
    });
    await catalog(get).searchParameterValues({
      categoryId: '21-20',
      parameterId: '600',
      query: 'bos',
      limit: 10,
    });

    expect(found).toEqual([{ id: 'AAADSZ', value: 'Bosch' }]);
    expect(get.mock.calls.filter(([path]) => path === '/api/values_lists')).toHaveLength(1);
  });

  it('should answer nothing for an attribute without a value list', async () => {
    const found = await catalog(searchHttp()).searchParameterValues({
      categoryId: '21-20',
      parameterId: 'T',
      query: 'x',
      limit: 10,
    });

    expect(found).toEqual([]);
  });

  it('should throw when the list cannot be read, never answer "no match"', async () => {
    const get = jest.fn((path: string) =>
      path === '/api/products/attributes'
        ? Promise.resolve({
            status: 200,
            data: {
              attributes: [{ code: '600', label: 'Producent', type: 'LIST', values_list: '2011' }],
            },
          })
        : Promise.reject(new MiraklApiException('down', 503))
    );

    await expect(
      catalog(get).searchParameterValues({
        categoryId: '21-20',
        parameterId: '600',
        query: 'bosch',
        limit: 10,
      })
    ).rejects.toBeInstanceOf(MiraklApiException);
  });
});
