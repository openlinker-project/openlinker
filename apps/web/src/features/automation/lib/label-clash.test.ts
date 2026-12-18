import { describe, expect, it } from 'vitest';

import { hasLabelClash, LABEL_CLASH_TRIGGERS } from './label-clash';

const rule = (over: Partial<Parameters<typeof hasLabelClash>[0]> = {}): Parameters<typeof hasLabelClash>[0] => ({
  trigger: 'order.packed',
  isActive: true,
  actions: ['dispatch-shipment', 'relay-status-to-source'],
  ...over,
});

describe('hasLabelClash', () => {
  it('should clash for an active rule with a dispatch step while labels are bought at acceptance', () => {
    expect(hasLabelClash(rule(), true)).toBe(true);
  });

  it.each(LABEL_CLASH_TRIGGERS)('should clash on the %s trigger', (trigger) => {
    expect(hasLabelClash(rule({ trigger }), true)).toBe(true);
  });

  it('should not clash on any other trigger', () => {
    expect(hasLabelClash(rule({ trigger: 'order.shipped' }), true)).toBe(false);
  });

  it('should not clash for an inactive rule', () => {
    expect(hasLabelClash(rule({ isActive: false }), true)).toBe(false);
  });

  it('should not clash without a dispatch-shipment step', () => {
    expect(hasLabelClash(rule({ actions: ['send-email'] }), true)).toBe(false);
  });

  it('should not clash while the connection does not buy labels at acceptance', () => {
    expect(hasLabelClash(rule(), false)).toBe(false);
  });
});
