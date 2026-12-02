import { describe, expect, it } from 'vitest';

import { DEFAULT_PACK_POLICY, differsFromDefaults, readPackPolicy } from './pack-policy';

describe('readPackPolicy', () => {
  it('should return the defaults for a missing config or key', () => {
    expect(readPackPolicy(null)).toEqual(DEFAULT_PACK_POLICY);
    expect(readPackPolicy({})).toEqual(DEFAULT_PACK_POLICY);
  });

  it('should fall back field by field when a value is unknown', () => {
    expect(readPackPolicy({ packPolicy: { doneCheck: 'x', afterDone: 'nextFree', shelf: 3 } })).toEqual({
      doneCheck: 'printed',
      afterDone: 'nextFree',
      shelf: 'hold',
    });
  });
});

describe('differsFromDefaults', () => {
  it('should be false for the defaults and true after any single change', () => {
    expect(differsFromDefaults({}, false)).toBe(false);
    expect(differsFromDefaults({ packPolicy: { shelf: 'report' } }, false)).toBe(true);
    expect(differsFromDefaults({ packPolicy: { doneCheck: 'none' } }, false)).toBe(true);
    expect(differsFromDefaults({}, true)).toBe(true);
  });
});
