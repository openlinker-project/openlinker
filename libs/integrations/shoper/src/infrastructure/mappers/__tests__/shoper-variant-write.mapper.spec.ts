import type { PublishProductCommand } from '@openlinker/core/listings';

import type { ShoperOption, ShoperOptionValue } from '../../../domain/types/shoper-api.types';
import {
  buildShoperVariantStockFields,
  findShoperOptionGroup,
  findShoperOptionValue,
  isSameShoperStockChoice,
  matchShoperOptionGroup,
  readShoperStockOptionMap,
  readShoperVariantChoices,
} from '../shoper-variant-write.mapper';

function option(id: string, groupId: string, name: string, extra: Partial<ShoperOption> = {}): ShoperOption {
  return { option_id: id, group_id: groupId, type: 'select', stock: '1', translations: { pl_PL: { name } }, ...extra };
}

const CHOICES = [
  { axis: 'Kolor', value: 'czerwony' },
  { axis: 'Rozmiar', value: 'M' },
];

describe('readShoperVariantChoices', () => {
  it('should give one value per axis, in the order of the shared axes', () => {
    const read = readShoperVariantChoices({
      groupId: 'p',
      attributes: [
        { name: 'rozmiar', value: 'M' },
        { name: 'Kolor', value: ' czerwony ' },
      ],
      groupAttributeValues: { Kolor: ['czerwony'], Rozmiar: ['M'] },
    });

    expect(read).toEqual({ ok: true, choices: CHOICES });
  });

  it('should name the axis this variant has no value for', () => {
    const read = readShoperVariantChoices({
      groupId: 'p',
      attributes: [{ name: 'Kolor', value: 'czerwony' }],
      groupAttributeValues: { Kolor: ['czerwony'], Rozmiar: ['M'] },
    });

    expect(read).toEqual({ ok: false, problem: 'this variant has no value for "Rozmiar"' });
  });

  it('should refuse a product whose variants share no axis', () => {
    expect(readShoperVariantChoices({ groupId: 'p', attributes: [], groupAttributeValues: {} }).ok).toBe(false);
  });
});

describe('option group matching', () => {
  it('should match a group that has exactly the axes as stock options', () => {
    const match = matchShoperOptionGroup([option('1', '9', 'Kolor'), option('2', '9', 'rozmiar ')], CHOICES, 'pl_PL');

    expect(match.ok && Object.fromEntries(match.optionIdByAxis)).toEqual({ kolor: '1', rozmiar: '2' });
  });

  it.each([
    ['a missing axis', [option('1', '9', 'Kolor')]],
    ['an extra option', [option('1', '9', 'Kolor'), option('2', '9', 'Rozmiar'), option('3', '9', 'Grawer', { stock: '0' })]],
    ['an option that makes no variants', [option('1', '9', 'Kolor'), option('2', '9', 'Rozmiar', { stock: '0' })]],
    ['a text option', [option('1', '9', 'Kolor'), option('2', '9', 'Rozmiar', { type: 'text' })]],
    ['two options of one name', [option('1', '9', 'Kolor'), option('2', '9', 'Kolor')]],
  ])('should not match a group with %s', (_label, options) => {
    expect(matchShoperOptionGroup(options, CHOICES, 'pl_PL').ok).toBe(false);
  });

  it('should pick the lowest-id group among several that match', () => {
    const options = [
      option('5', '20', 'Kolor'),
      option('6', '20', 'Rozmiar'),
      option('1', '12', 'Kolor'),
      option('2', '12', 'Rozmiar'),
    ];

    expect(findShoperOptionGroup(options, CHOICES, 'pl_PL')?.groupId).toBe('12');
  });
});

describe('findShoperOptionValue', () => {
  const value = (id: string, text: string): ShoperOptionValue => ({
    ovalue_id: id,
    option_id: '1',
    translations: { pl_PL: { value: text } },
  });

  it('should find a value whatever its case and spacing, taking the lowest id', () => {
    const entry = {
      option: option('1', '9', 'Kolor'),
      values: new Map([
        ['31', value('31', 'Czerwony')],
        ['17', value('17', ' czerwony')],
        ['18', value('18', 'niebieski')],
      ]),
    };

    expect(findShoperOptionValue(entry, 'CZERWONY', 'pl_PL')).toBe('17');
    expect(findShoperOptionValue(entry, 'zielony', 'pl_PL')).toBeNull();
  });
});

describe('stock options', () => {
  it('should read string and number ids, and an empty array as no options', () => {
    expect(readShoperStockOptionMap({ '10': '68', '11': 70 })).toEqual(
      new Map([
        ['10', '68'],
        ['11', '70'],
      ]),
    );
    expect(readShoperStockOptionMap([])).toEqual(new Map());
    expect(readShoperStockOptionMap({ a: 'b' })).toBeNull();
  });

  it('should compare a row choice exactly', () => {
    expect(isSameShoperStockChoice({ '10': '68', '11': '70' }, { 10: 68, 11: 70 })).toBe(true);
    expect(isSameShoperStockChoice({ '10': '68' }, { 10: 68, 11: 70 })).toBe(false);
    expect(isSameShoperStockChoice([], { 10: 68 })).toBe(false);
  });
});

describe('buildShoperVariantStockFields', () => {
  const cmd = {
    price: { amount: 59.99, currency: 'PLN' },
    stock: 7,
    sku: 'TS-1',
    barcode: '4006381333931',
    weight: 0.2,
  } as PublishProductCommand;

  it('should write the own price and weight, the codes and the stock', () => {
    expect(buildShoperVariantStockFields(cmd, { writeStock: true, warehousesEnabled: false })).toEqual({
      price: 59.99,
      price_type: 1,
      stock: 7,
      code: 'TS-1',
      ean: '4006381333931',
      weight: 0.2,
      weight_type: 1,
    });
  });

  it('should leave the stock out when it is kept or owned by the warehouses', () => {
    expect(buildShoperVariantStockFields(cmd, { writeStock: false, warehousesEnabled: false })).not.toHaveProperty('stock');
    expect(buildShoperVariantStockFields(cmd, { writeStock: true, warehousesEnabled: true })).not.toHaveProperty('stock');
  });
});
