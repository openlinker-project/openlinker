import { describe, expect, it } from 'vitest';
import { ORDER_DETAIL_TAB_IDS, resolveOrderDetailTab, tabForAnchor } from './order-detail-tabs';

const resolve = (tabParam: string | null, hash = '', hasRetryShipmentId = false) =>
  resolveOrderDetailTab({ tabParam, hash, hasRetryShipmentId });

describe('resolveOrderDetailTab', () => {
  it('should have exactly six tabs', () => {
    expect(ORDER_DETAIL_TAB_IDS).toEqual(['overview', 'shipping', 'returns', 'notes', 'history', 'technical']);
  });
  it('should use the tab param when it names a current tab', () => {
    expect(resolve('shipping')).toBe('shipping');
    expect(resolve('history')).toBe('history');
  });
  it('should ignore an unknown tab param and fall back to the default', () => {
    expect(resolve('nope')).toBe('overview');
  });
  it.each([
    ['documents', 'shipping'],
    ['packing', 'overview'],
  ])('should send the legacy ?tab=%s to %s', (legacy, expected) => {
    expect(resolve(legacy)).toBe(expected);
  });
  it('should not treat an object prototype key as a legacy alias', () => {
    expect(resolve('constructor')).toBe('overview');
  });
  it.each([
    ['shipment', 'shipping'],
    ['invoicing', 'shipping'],
    ['packing', 'overview'],
    ['hold', 'overview'],
    ['order-notes', 'notes'],
    ['order-raw-snapshot', 'technical'],
  ])('should map the anchor #%s onto %s', (anchor, expected) => {
    expect(tabForAnchor(anchor)).toBe(expected);
    expect(resolve(null, `#${anchor}`)).toBe(expected);
  });
  it('should return null for an unknown anchor', () => {
    expect(tabForAnchor('unknown')).toBeNull();
  });
  it('should let the tab param win over a legacy anchor', () => {
    expect(resolve('notes', '#shipment')).toBe('notes');
    expect(resolve('technical')).toBe('technical');
    expect(resolve('returns', '#shipment')).toBe('returns');
  });
  it('should land a retryShipmentId link on shipping', () => {
    expect(resolve(null, '', true)).toBe('shipping');
  });
});
