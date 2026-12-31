/**
 * InPost Von Halsky Category Mapper - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers/__tests__
 */
import { readVonHalskyCategoryParameters, readVonHalskyCategoryTree } from '../vonhalsky-category.mapper';

describe('readVonHalskyCategoryTree', () => {
  it('should flatten the tree and keep each parent', () => {
    expect(
      readVonHalskyCategoryTree([
        {
          id: 'home',
          name: 'Dom',
          leaf: false,
          children: [{ id: 'lamps', name: 'Lampy', leaf: true, children: [] }],
        },
        { id: 'sport', name: 'Sport', leaf: false },
      ]),
    ).toEqual([
      { id: 'home', name: 'Dom', parentId: null, leaf: false },
      { id: 'lamps', name: 'Lampy', parentId: 'home', leaf: true },
      { id: 'sport', name: 'Sport', parentId: null, leaf: false },
    ]);
  });

  it.each([
    ['an empty tree', []],
    ['an object', { data: [] }],
    ['a category without a name', [{ id: 'home', children: [] }]],
    ['a child without an id', [{ id: 'home', name: 'Dom', children: [{ name: 'Lampy' }] }]],
  ])('should refuse %s, because the sync deletes what it does not see', (_case, tree) => {
    expect(() => readVonHalskyCategoryTree(tree)).toThrow();
  });
});

describe('readVonHalskyCategoryParameters', () => {
  it('should put the brand and the manufacturer number before the attributes', () => {
    expect(readVonHalskyCategoryParameters([])).toMatchObject([
      { id: 'product.brand', name: 'Marka', required: true, section: 'product' },
      { id: 'product.manufacturerProductNumber', required: false, section: 'product' },
    ]);
  });

  it('should map types, required attributes and active options', () => {
    const [, , color, width, note] = readVonHalskyCategoryParameters([
      {
        id: 'color',
        name: 'Kolor',
        type: 'DICTIONARY',
        expectedValue: 'AT_LEAST_ONE',
        dictionary: {
          options: [
            { id: 'red', value: 'czerwony', lang: 'pl', active: true },
            { id: 'red-en', value: 'red', lang: 'en', active: true },
            { id: 'old', value: 'stary', lang: 'pl', active: false },
          ],
        },
      },
      {
        id: 'width',
        name: 'Szerokość',
        type: 'NUMERIC_FLOAT',
        expectedValue: 'ONE',
        unitOfMeasureDetails: { symbol: 'cm' },
      },
      { id: 'note', name: 'Uwagi', type: 'LONG_TEXT', expectedValue: 'AT_MOST_ONE' },
    ]);
    expect(color).toEqual({
      id: 'color',
      name: 'Kolor',
      type: 'dictionary',
      required: true,
      multiValue: true,
      dictionary: [{ id: 'red', value: 'czerwony' }],
      restrictions: { multipleChoices: true },
      section: 'product',
    });
    expect(width).toMatchObject({ type: 'float', required: true, multiValue: false, unit: 'cm' });
    expect(note).toMatchObject({ type: 'string', required: false, restrictions: { maxLength: 1024 } });
  });

  it('should refuse an attribute that it cannot name, because it can be a required one', () => {
    expect(() => readVonHalskyCategoryParameters([{ id: 'color' }])).toThrow('no id or no name');
  });
});
