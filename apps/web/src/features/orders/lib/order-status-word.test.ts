/**
 * order-status-word tests (#4562): one word per order, and a popover that
 * never repeats it.
 */
import { describe, expect, it } from 'vitest';
import { OrderLifecyclePhaseValues } from './order-lifecycle-phase.types';
import { deriveOrderStatusWord, statusDetailHides } from './order-status-word';

const copy = {
  phases: {
    ready: 'Gotowe',
    in_transit: 'Wysłane',
    delivered: 'Doręczone',
    blocked: 'Zablokowane',
    fulfillment_failed: 'Błąd',
    held: 'Wstrzymane',
    amending: 'Zmieniane',
    cancelled: 'Anulowane',
    vendor_authoritative: 'Zewnętrzne',
  },
  inProgress: 'W toku',
};
const synced = { key: 'synced' as const, label: 'Zsynchronizowano', tone: 'success' as const };
const dispatch = { key: 'awaiting_dispatch' as const, label: 'Do wysłania', tone: 'info' as const };
const mapping = { key: 'awaiting_mapping' as const, label: 'Czeka na mapowanie', tone: 'warning' as const };
const failing = { key: 'needs_attention' as const, label: 'Wymaga uwagi', tone: 'error' as const };

describe('deriveOrderStatusWord', () => {
  it('takes the word from the phase when the health is not a problem', () => {
    for (const phase of OrderLifecyclePhaseValues) {
      const word = deriveOrderStatusWord(phase, synced, copy);
      expect(word.label).toBe(copy.phases[phase]);
      expect(word.source).toBe('phase');
    }
    expect(deriveOrderStatusWord('ready', dispatch, copy).source).toBe('phase');
  });

  it('lets a problem health outrank a quiet phase', () => {
    for (const phase of ['ready', 'in_transit', 'delivered', 'cancelled', 'held'] as const) {
      expect(deriveOrderStatusWord(phase, failing, copy)).toEqual({
        label: 'Wymaga uwagi',
        tone: 'error',
        source: 'health',
      });
    }
    expect(deriveOrderStatusWord('ready', mapping, copy)).toEqual({
      label: 'Czeka na mapowanie',
      tone: 'warning',
      source: 'health',
    });
  });

  it('keeps a blocking phase word, read as an error', () => {
    for (const phase of ['blocked', 'fulfillment_failed'] as const) {
      expect(deriveOrderStatusWord(phase, failing, copy)).toEqual({
        label: copy.phases[phase],
        tone: 'error',
        source: 'phase',
      });
    }
  });

  it('falls back to a health that is news when the order has no phase', () => {
    expect(deriveOrderStatusWord(undefined, failing, copy)).toEqual({
      label: 'Wymaga uwagi',
      tone: 'error',
      source: 'health',
    });
    expect(deriveOrderStatusWord(undefined, dispatch, copy)).toEqual({
      label: 'Do wysłania',
      tone: 'info',
      source: 'health',
    });
  });

  it('never headlines a successful sync', () => {
    expect(deriveOrderStatusWord(undefined, synced, copy)).toEqual({
      label: 'W toku',
      tone: 'neutral',
      source: 'fallback',
    });
  });
});

describe('statusDetailHides', () => {
  it('hides the badge the headline word came from, and only that one', () => {
    expect(statusDetailHides('phase')).toEqual({ phase: false });
    expect(statusDetailHides('health')).toEqual({ health: false });
    expect(statusDetailHides('fallback')).toEqual({});
  });
});
