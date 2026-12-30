/**
 * Parameter value search helpers: tests (#4616)
 */
import { describe, expect, it } from 'vitest';

import { findListedEntry, foldValueLabel } from './parameter-value-search';

describe('parameter value search helpers', () => {
  it('should fold case, diacritics and spaces like the server', () => {
    expect(foldValueLabel('  Łódź   Kaliska ')).toBe('lodz kaliska');
  });

  it('should find only an entry whose label is the typed text', () => {
    const entries = [
      { id: 'A', value: 'Bosch Professional' },
      { id: 'B', value: 'Bosch' },
    ];
    expect(findListedEntry(entries, ' bosch ')).toEqual({ id: 'B', value: 'Bosch' });
    expect(findListedEntry(entries, 'Bos')).toBeUndefined();
    expect(findListedEntry(entries, '')).toBeUndefined();
  });
});
