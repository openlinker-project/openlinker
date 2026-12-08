import {
  DEFAULT_PACK_POLICY,
  describeInvalidPackPolicy,
  readPackPolicy,
} from './pack-policy.types';

describe('readPackPolicy', () => {
  it('should return the defaults when the config is null or has no key', () => {
    expect(readPackPolicy(null)).toEqual(DEFAULT_PACK_POLICY);
    expect(readPackPolicy({})).toEqual(DEFAULT_PACK_POLICY);
  });

  it('should return the defaults when the key is not an object', () => {
    expect(readPackPolicy({ packPolicy: 'printed' })).toEqual(DEFAULT_PACK_POLICY);
    expect(readPackPolicy({ packPolicy: ['none'] })).toEqual(DEFAULT_PACK_POLICY);
  });

  it('should read a valid policy', () => {
    expect(
      readPackPolicy({ packPolicy: { doneCheck: 'none', afterDone: 'nextFree', shelf: 'report' } }),
    ).toEqual({ doneCheck: 'none', afterDone: 'nextFree', shelf: 'report' });
  });

  it('should default one bad field without touching the others', () => {
    expect(
      readPackPolicy({ packPolicy: { doneCheck: 'bogus', afterDone: 'nextMine', shelf: 7 } }),
    ).toEqual({ doneCheck: 'printed', afterDone: 'nextMine', shelf: 'hold' });
  });
});

describe('describeInvalidPackPolicy', () => {
  it('should accept an absent or null key', () => {
    expect(describeInvalidPackPolicy({})).toBeNull();
    expect(describeInvalidPackPolicy({ packPolicy: null })).toBeNull();
    expect(describeInvalidPackPolicy(undefined)).toBeNull();
  });

  it('should accept a partial valid object', () => {
    expect(describeInvalidPackPolicy({ packPolicy: { shelf: 'report' } })).toBeNull();
  });

  it('should refuse a non-object', () => {
    expect(describeInvalidPackPolicy({ packPolicy: 'x' })?.path).toBe('packPolicy');
    expect(describeInvalidPackPolicy({ packPolicy: [] })?.path).toBe('packPolicy');
  });

  it('should name the field with an unknown value', () => {
    expect(describeInvalidPackPolicy({ packPolicy: { afterDone: 'later' } })?.path).toBe(
      'packPolicy.afterDone',
    );
    expect(describeInvalidPackPolicy({ packPolicy: { doneCheck: 1 } })?.path).toBe(
      'packPolicy.doneCheck',
    );
  });

  it('should name an unknown sub-key', () => {
    expect(describeInvalidPackPolicy({ packPolicy: { colour: 'red' } })?.path).toBe(
      'packPolicy.colour',
    );
  });

  it('should never echo the submitted value', () => {
    const issue = describeInvalidPackPolicy({ packPolicy: { shelf: 'SECRET-VALUE' } });
    expect(JSON.stringify(issue)).not.toContain('SECRET-VALUE');
  });
});
