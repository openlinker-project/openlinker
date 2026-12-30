/**
 * Order Lifecycle Phase - the mirrored vocabulary and its guard (#2310)
 *
 * @module apps/web/src/features/orders/lib
 */
import { describe, expect, it } from 'vitest';

import { OrderLifecyclePhaseValues, isOrderLifecyclePhase } from './order-lifecycle-phase.types';

describe('order lifecycle phase mirror', () => {
  it('should declare the nine phases in the backend precedence order', () => {
    expect([...OrderLifecyclePhaseValues]).toEqual([
      'cancelled',
      'vendor_authoritative',
      'delivered',
      'in_transit',
      'fulfillment_failed',
      'held',
      'amending',
      'blocked',
      'ready',
    ]);
  });
});

describe('isOrderLifecyclePhase', () => {
  it.each(OrderLifecyclePhaseValues)('should accept the known phase %s', (phase) => {
    expect(isOrderLifecyclePhase(phase)).toBe(true);
  });

  it('should reject an unknown value, null and a non-string', () => {
    expect(isOrderLifecyclePhase('returned')).toBe(false);
    expect(isOrderLifecyclePhase(null)).toBe(false);
    expect(isOrderLifecyclePhase(undefined)).toBe(false);
    expect(isOrderLifecyclePhase(3)).toBe(false);
  });
});
