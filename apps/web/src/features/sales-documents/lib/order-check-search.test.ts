/**
 * Order check search tests (#4437 S7)
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_ORDER_CHECK_FILTERS,
  activeOrderCheckChips,
  clearOrderCheckChip,
  outcomeKey,
  parseOrderCheckSearch,
  toOrderCheckParams,
  toOrderCheckSearch,
} from './order-check-search';

describe('order check search', () => {
  it('should default to the waiting tab with no filters when the URL is empty', () => {
    expect(parseOrderCheckSearch(new URLSearchParams())).toEqual(EMPTY_ORDER_CHECK_FILTERS);
    expect(toOrderCheckParams(EMPTY_ORDER_CHECK_FILTERS)).toEqual({ tab: 'waiting' });
  });

  it('should round-trip every filter through the URL when they are set', () => {
    const search = new URLSearchParams(
      'q=OL-1&country=de&connectionId=allegro&tax=yes&wants=unknown&amountFrom=450&amountBelow=1000,5&currency=eur&payment=cash_on_delivery&tab=all&outcome=held&order=o1'
    );
    const filters = parseOrderCheckSearch(search);
    expect(filters).toMatchObject({ country: 'DE', currency: 'EUR', tax: 'yes', wants: 'unknown', tab: 'all' });
    expect(parseOrderCheckSearch(toOrderCheckSearch(filters))).toEqual(filters);
  });

  it('should drop values it does not know rather than guess them', () => {
    const filters = parseOrderCheckSearch(new URLSearchParams('tax=maybe&payment=barter&tab=later&amountFrom=12abc'));
    expect(filters.tax).toBeNull();
    expect(filters.payment).toBeNull();
    expect(filters.tab).toBe('waiting');
    expect(filters.amountFrom).toBe('12');
  });

  it('should send only a complete amount and turn a comma into a decimal point', () => {
    expect(toOrderCheckParams({ ...EMPTY_ORDER_CHECK_FILTERS, amountFrom: '12,', amountBelow: '99,5' })).toEqual({
      tab: 'waiting',
      amountBelow: '99.5',
    });
  });

  it('should ask for waiting orders only when an outcome is chosen, and keep the outcome client-side', () => {
    const params = toOrderCheckParams({ ...EMPTY_ORDER_CHECK_FILTERS, tab: 'issued', outcome: 'held', order: 'o1' });
    expect(params).toEqual({ tab: 'waiting' });
  });

  it('should ask for orders with no source instead of a channel when unknown source is on', () => {
    const params = toOrderCheckParams({ ...EMPTY_ORDER_CHECK_FILTERS, connectionId: 'allegro', sourceUnknown: true });
    expect(params).toEqual({ tab: 'waiting', sourceUnknown: true });
  });

  it('should list the facts filters as chips and clear one at a time', () => {
    const filters = { ...EMPTY_ORDER_CHECK_FILTERS, country: 'PL', sourceUnknown: true, tax: 'no' as const, amountBelow: '450', payment: 'online' as const };
    expect(activeOrderCheckChips(filters)).toEqual(['sourceUnknown', 'tax', 'amount', 'payment']);
    expect(clearOrderCheckChip(filters, 'amount')).toMatchObject({ amountFrom: '', amountBelow: '' });
    expect(clearOrderCheckChip(filters, 'sourceUnknown').sourceUnknown).toBe(false);
    expect(clearOrderCheckChip(filters, 'tax').tax).toBeNull();
  });

  it('should put every held reason into one held bucket', () => {
    expect(outcomeKey({ kind: 'unresolved', reason: 'conflicting-rules-equal-priority' })).toBe('held');
    expect(outcomeKey({ kind: 'unresolved', reason: 'no-configuration-for-country' })).toBe('held');
    expect(outcomeKey({ kind: 'route', documentKind: 'invoice', connectionId: 'kasa' })).toBe('invoice:kasa');
  });
});
