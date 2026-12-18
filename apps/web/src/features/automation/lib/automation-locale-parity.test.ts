/**
 * Locale parity for the automations copy (#4408, #4409)
 *
 * Every operator sentence that is keyed by a code must exist in both languages,
 * and copy that claimed something main does not do must stay gone.
 */
import { describe, expect, it } from 'vitest';
import en from '../../../locales/en/automation.json';
import pl from '../../../locales/pl/automation.json';

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe('automation locale', () => {
  it('should carry the same keys in Polish and English', () => {
    const missing = keys(pl).filter((key) => !keys(en).includes(key));
    const extra = keys(en).filter((key) => !keys(pl).includes(key));
    // Plural forms legitimately differ per language, so compare the stems.
    const stem = (key: string): string => key.replace(/\.(one|few|many|other)$/, '');
    expect([...new Set(missing.map(stem))].filter((k) => !keys(en).map(stem).includes(k))).toEqual([]);
    expect([...new Set(extra.map(stem))].filter((k) => !keys(pl).map(stem).includes(k))).toEqual([]);
  });

  it('should have a sentence in both languages for each action that does not work yet', () => {
    for (const action of ['issue-sales-document', 'dispatch-shipment', 'place-hold', 'release-hold']) {
      expect((pl.availabilityReasons as Record<string, string>)[action]).toBeTruthy();
      expect((en.availabilityReasons as Record<string, string>)[action]).toBeTruthy();
    }
  });

  it('should no longer claim that runs, conflicts or dispositions are not recorded or handled', () => {
    const text = JSON.stringify(pl) + JSON.stringify(en);
    expect(text).not.toMatch(/nie zapisuje jeszcze działań automatyzacji/);
    expect(text).not.toMatch(/does not record what automations did yet/);
    expect(text).not.toMatch(/Konflikty nie są jeszcze zapisywane/);
    expect(text).not.toMatch(/zutylizowane lub przekazane dalej/);
    expect(text).not.toMatch(/Sprawdzane okresowo/);
  });

  it('should describe the two clock events as checked every 15 minutes', () => {
    for (const trigger of ['order.on_hold_for', 'order.dispatch_deadline_near']) {
      expect((pl.triggers as Record<string, { description: string }>)[trigger].description).toContain('co 15 minut');
    }
  });
});
