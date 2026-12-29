/**
 * Shipping-notice moment merge tests (#4465)
 *
 * The moment is nested in `config.shipping`, and the config is replaced whole
 * on save, so the merge must keep every other key: the rest of `config` and the
 * namespace's own siblings (a carrier's old `notifyMarketplaceOnLabelPurchase`
 * among them).
 *
 * @module features/connections/components
 */
import { describe, expect, it } from 'vitest';
import { mergeStructuredIntoConfig } from './edit-connection.schema';

describe('trackingNoticeMoment merge', () => {
  it('should write the chosen moment into the shipping namespace', () => {
    expect(mergeStructuredIntoConfig({}, { trackingNoticeMoment: 'on-label' })).toEqual({
      shipping: { trackingNoticeMoment: 'on-label' },
    });
  });

  it('should write the default as an explicit value, never a delete', () => {
    const merged = mergeStructuredIntoConfig(
      { shipping: { trackingNoticeMoment: 'on-label' } },
      { trackingNoticeMoment: 'on-handover' },
    );
    expect(merged).toEqual({ shipping: { trackingNoticeMoment: 'on-handover' } });
  });

  it('should keep other config keys and other shipping keys unchanged', () => {
    const base = {
      environment: 'production',
      shipping: { otherFlag: 'keep', nested: { a: 1 } },
    };
    const merged = mergeStructuredIntoConfig(base, { trackingNoticeMoment: 'on-label' });
    expect(merged).toEqual({
      environment: 'production',
      shipping: { otherFlag: 'keep', nested: { a: 1 }, trackingNoticeMoment: 'on-label' },
    });
    expect(base.shipping).toEqual({ otherFlag: 'keep', nested: { a: 1 } });
  });

  it('should replace a namespace that is not a plain object', () => {
    for (const shipping of [true, 'on', null, [1]]) {
      const merged = mergeStructuredIntoConfig({ shipping }, { trackingNoticeMoment: 'on-label' });
      expect(merged.shipping).toEqual({ trackingNoticeMoment: 'on-label' });
    }
  });

  it('should leave the shipping namespace untouched when the field is absent', () => {
    const base = { shipping: { trackingNoticeMoment: 'on-label', otherFlag: 1 } };
    const merged = mergeStructuredIntoConfig(base, { fulfilmentOwnedByDestination: true });
    expect(merged.shipping).toEqual(base.shipping);
  });
});
