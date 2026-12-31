/**
 * Refund observation config merge tests (#4767)
 *
 * Only an operator's choice is written. A connection that made none keeps no
 * key, so the adapter's default stays in force.
 *
 * @module apps/web/src/features/connections/components
 */
import { describe, expect, it } from 'vitest';
import { mergeStructuredIntoConfig } from './edit-connection.schema';
import { effectiveRefundObservation, readRefundObservationSetting } from '../lib/refund-observation';

describe('mergeStructuredIntoConfig refundObservation', () => {
  it('should write an explicit true or false', () => {
    expect(mergeStructuredIntoConfig({ a: 1 }, { refundObservation: true })).toEqual({
      a: 1,
      refundObservation: true,
    });
    expect(mergeStructuredIntoConfig({ a: 1 }, { refundObservation: false })).toEqual({
      a: 1,
      refundObservation: false,
    });
  });

  it('should leave the config alone when no choice was made', () => {
    expect(mergeStructuredIntoConfig({ a: 1 }, { refundObservation: null })).toEqual({ a: 1 });
  });
});

describe('refund observation reader', () => {
  it('should read only a boolean as a choice', () => {
    expect(readRefundObservationSetting({ refundObservation: true })).toBe(true);
    expect(readRefundObservationSetting({ refundObservation: 'true' })).toBeNull();
    expect(readRefundObservationSetting({})).toBeNull();
  });

  it('should fall back to the default only when there is no choice', () => {
    expect(effectiveRefundObservation(null, true)).toBe(true);
    expect(effectiveRefundObservation(false, true)).toBe(false);
  });
});
