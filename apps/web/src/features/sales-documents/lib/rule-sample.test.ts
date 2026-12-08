/**
 * Rule sample tests (#4437)
 */
import { describe, expect, it } from 'vitest';
import {
  NO_MARKET_COUNTRY,
  decodePickedExample,
  encodePickedExample,
  exampleSample,
  ruleSamples,
  sampleOrderOf,
  savedRulesDryRun,
  toSamplePayment,
} from './rule-sample';

describe('rule samples', () => {
  it('should keep unknown facts absent in the dry-run sample order', () => {
    const order = sampleOrderOf(
      { ch: '', tax: 'unknown', wants: 'no', total: '12,50', cur: 'PLN', pay: '' },
      'PL'
    );
    expect(order).toEqual({
      country: 'PL',
      totalGross: 12.5,
      currency: 'PLN',
      buyerWantsInvoice: false,
    });
  });

  it('should ship a rest-of-the-world sample to a country with no settings', () => {
    expect(sampleOrderOf(ruleSamples(['a'])[0], '*').country).toBe(NO_MARKET_COUNTRY);
  });

  it('should drop repeated samples when there are fewer channels', () => {
    expect(ruleSamples(['a', 'b', 'c'])).toHaveLength(5);
    expect(new Set(ruleSamples([]).map((s) => JSON.stringify(s))).size).toBe(
      ruleSamples([]).length
    );
  });

  it('should build an example two overlapping rules both match', () => {
    const sample = exampleSample(
      [
        {
          conditions: [
            { field: 'buyerHasTaxId', op: 'eq', boolValue: true },
            { field: 'orderTotalGross', op: 'gte', amount: '450', currency: 'PLN' },
          ],
        },
        {
          conditions: [
            { field: 'paymentMethod', op: 'in', values: ['online', 'cash_on_delivery'] },
            { field: 'orderTotalGross', op: 'lt', amount: '1000', currency: 'PLN' },
          ],
        },
      ],
      'allegro'
    );
    expect(sample).toEqual({
      ch: 'allegro',
      tax: 'yes',
      wants: 'unknown',
      total: '725',
      cur: 'PLN',
      pay: 'online',
    });
  });

  it('should trace a picked example under the saved rules only', () => {
    const input = savedRulesDryRun(ruleSamples(['a'])[0], 'PL', 'kasa', 'invoice');
    expect(input.country).toBe(NO_MARKET_COUNTRY);
    expect(input.sampleOrder.country).toBe('PL');
  });

  it('should round-trip a picked example and refuse a malformed one', () => {
    const picked = { sample: ruleSamples(['a'])[0], country: 'PL', label: 'a, every order' };
    expect(decodePickedExample(encodePickedExample(picked))).toEqual(picked);
    expect(decodePickedExample('{"sample":{"tax":"maybe"}}')).toBeNull();
    expect(decodePickedExample('not json')).toBeNull();
    expect(decodePickedExample(null)).toBeNull();
  });

  it('should read an unknown payment as unknown', () => {
    expect(toSamplePayment('online')).toBe('online');
    expect(toSamplePayment('barter')).toBe('');
  });
});
