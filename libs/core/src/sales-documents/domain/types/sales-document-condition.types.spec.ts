/**
 * Condition-vocabulary rule tests (#3189, #3241 review)
 *
 * `compareDecimalAmountStrings` was shipped with no test and no caller while
 * the architecture overview described it as the routing comparison. The doc is
 * corrected; this pins the behaviour so its real consumer (#3190's overlap
 * detector, which intersects two AUTHORED amounts) rests on something the
 * build checks rather than on inspection.
 *
 * @module libs/core/src/sales-documents/domain/types
 */
import type { SalesDocumentCondition } from './sales-document-condition.types';
import {
  compareDecimalAmountStrings,
  computeSalesDocumentConditionsHash,
  isCurrencyCode,
  isDecimalAmountString,
  isSalesDocumentCondition,
} from './sales-document-condition.types';

describe('compareDecimalAmountStrings', () => {
  it('orders by value, not lexically', () => {
    // The whole point: '9.00' sorts after '10.00' as text.
    expect(compareDecimalAmountStrings('9.00', '10.00')).toBeLessThan(0);
    expect(compareDecimalAmountStrings('10.00', '9.00')).toBeGreaterThan(0);
  });

  it('treats differently-written equal amounts as equal', () => {
    expect(compareDecimalAmountStrings('450', '450.00')).toBe(0);
    expect(compareDecimalAmountStrings('450.5', '450.50')).toBe(0);
  });

  it('compares fractional parts of different widths correctly', () => {
    expect(compareDecimalAmountStrings('450.5', '450.45')).toBeGreaterThan(0);
    expect(compareDecimalAmountStrings('0.1', '0.09')).toBeGreaterThan(0);
  });

  // The reason the function exists rather than `parseFloat`: this pair is
  // exactly equal as decimals and unequal as binary floats.
  it('does not reintroduce binary-float error', () => {
    expect(compareDecimalAmountStrings('0.1', '0.1')).toBe(0);
    expect(compareDecimalAmountStrings('1234567890123456789.01', '1234567890123456789.02')).toBeLessThan(0);
  });
});

describe('isDecimalAmountString', () => {
  it.each(['0', '450', '450.00', '0.05'])('accepts %s', (value) => {
    expect(isDecimalAmountString(value)).toBe(true);
  });

  it.each(['', ' ', '450,00', '-1', 'abc', '450.', 4.5, null, undefined])(
    'rejects %p',
    (value) => {
      expect(isDecimalAmountString(value)).toBe(false);
    },
  );
});

describe('isCurrencyCode', () => {
  it.each(['PLN', 'EUR'])('accepts %s', (value) => {
    expect(isCurrencyCode(value)).toBe(true);
  });

  it.each(['pln', 'PL', 'PLNN', '', 123, null])('rejects %p', (value) => {
    expect(isCurrencyCode(value)).toBe(false);
  });
});

describe('isSalesDocumentCondition', () => {
  it('accepts each arm of the closed vocabulary', () => {
    expect(isSalesDocumentCondition({ field: 'buyerHasTaxId', op: 'eq', value: true })).toBe(true);
    expect(isSalesDocumentCondition({ field: 'orderCountry', op: 'eq', value: 'PL' })).toBe(true);
    expect(
      isSalesDocumentCondition({
        field: 'orderTotalGross',
        op: 'lt',
        amount: '450.00',
        currency: 'PLN',
      }),
    ).toBe(true);
  });

  // Callers read `false` as "this rule never matches", silently - which is why
  // the narrowing has to be exact rather than forgiving.
  it('rejects an amount condition carrying a JSON number', () => {
    expect(
      isSalesDocumentCondition({
        field: 'orderTotalGross',
        op: 'lt',
        amount: 450,
        currency: 'PLN',
      }),
    ).toBe(false);
  });

  it('rejects a legacy thresholdRef-shaped condition', () => {
    expect(
      isSalesDocumentCondition({
        field: 'orderTotalGross',
        op: 'lt',
        thresholdRef: 'pl-simplified-invoice-2026',
      }),
    ).toBe(false);
  });

  it('rejects an unknown field and a mismatched operator', () => {
    expect(isSalesDocumentCondition({ field: 'orderWeight', op: 'lt', amount: '1', currency: 'PLN' })).toBe(false);
    expect(isSalesDocumentCondition({ field: 'buyerHasTaxId', op: 'gte', value: true })).toBe(false);
  });
});

describe('isSalesDocumentCondition - #4437 fields', () => {
  it.each<unknown>([
    { field: 'sourceConnection', op: 'in', values: ['conn-a'] },
    { field: 'sourceConnection', op: 'notIn', values: ['conn-a', 'conn-b'] },
    { field: 'paymentMethod', op: 'in', values: ['online', 'cash_on_delivery'] },
    { field: 'buyerWantsInvoice', op: 'eq', value: true },
    { field: 'orderCurrency', op: 'eq', value: 'EUR' },
  ])('accepts %p', (value) => {
    expect(isSalesDocumentCondition(value)).toBe(true);
  });

  it.each<unknown>([
    { field: 'sourceConnection', op: 'in', values: [] },
    { field: 'sourceConnection', op: 'eq', values: ['conn-a'] },
    { field: 'sourceConnection', op: 'in', values: [''] },
    { field: 'sourceConnection', op: 'in', values: Array.from({ length: 501 }, (_, i) => `c${i}`) },
    { field: 'paymentMethod', op: 'notIn', values: ['online'] },
    { field: 'paymentMethod', op: 'in', values: ['unknown'] },
    { field: 'buyerWantsInvoice', op: 'eq', value: 'yes' },
    { field: 'orderCurrency', op: 'eq', value: 'eur' },
  ])('rejects %p', (value) => {
    expect(isSalesDocumentCondition(value)).toBe(false);
  });
});

describe('computeSalesDocumentConditionsHash', () => {
  // Pinned from the code before #4437. A change here re-keys every persisted
  // rule: the hash is a column of the duplicate-guard unique index.
  it.each<[string, SalesDocumentCondition[]]>([
    ['481a58ae7441df8921c0707a9d4f1df8f3a6ee5e6e548f0b3538a50c55c5e30c', [{ field: 'buyerHasTaxId', op: 'eq', value: true }]],
    ['2afe8eb47be7d90059af45c89106788b5bc3465198f954ee2c10f4680b77f14b', [{ field: 'buyerHasTaxId', op: 'eq', value: false }]],
    ['04773a58ee8dc6ffe860c8786837dd3264da125a821325872e940ddcf7bd8289', [{ field: 'orderCountry', op: 'eq', value: 'PL' }]],
    ['c5885ec4de25d9d56c586f262df6c99aa5745422d7c2d41a1efc270b7443aaa9', [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }]],
    [
      'c1e5ebfbff2390ee356df3bf3855d86f30703ada6ddd6f232612b2da44eeb033',
      [
        { field: 'orderTotalGross', op: 'gte', amount: '450.00', currency: 'PLN' },
        { field: 'buyerHasTaxId', op: 'eq', value: false },
      ],
    ],
  ])('keeps the pre-#4437 hash %s', (hash, conditions) => {
    expect(computeSalesDocumentConditionsHash(conditions)).toBe(hash);
  });

  it('hashes a value set independently of its order and repeats', () => {
    expect(
      computeSalesDocumentConditionsHash([{ field: 'sourceConnection', op: 'in', values: ['b', 'a', 'b'] }]),
    ).toBe(computeSalesDocumentConditionsHash([{ field: 'sourceConnection', op: 'in', values: ['a', 'b'] }]));
  });

  it('tells in and notIn apart', () => {
    expect(
      computeSalesDocumentConditionsHash([{ field: 'sourceConnection', op: 'in', values: ['a'] }]),
    ).not.toBe(computeSalesDocumentConditionsHash([{ field: 'sourceConnection', op: 'notIn', values: ['a'] }]));
  });
});
