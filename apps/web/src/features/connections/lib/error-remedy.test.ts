import { describe, expect, it } from 'vitest';
import { errorRemedyOf, missingPermissionOf } from './error-remedy';

describe('errorRemedyOf', () => {
  it('should point at the token when the platform answered 401', () => {
    expect(
      errorRemedyOf('Marketplace orders poll failed: Shoper API returned HTTP 401: unauthorized_client: Provided access token is invalid'),
    ).toBe('auth');
  });

  it('should point at permissions for a 403 or a missing scope', () => {
    expect(errorRemedyOf('HTTP 403 insufficient_scope')).toBe('permission');
  });

  it('should point at the request limit for a 429', () => {
    expect(errorRemedyOf('Too Many Requests (429)')).toBe('rateLimit');
  });

  it('should say the shop did not answer for a 503 or a timeout', () => {
    expect(errorRemedyOf('Request failed with status 503')).toBe('unavailable');
    expect(errorRemedyOf('connect ETIMEDOUT 1.2.3.4:443')).toBe('unavailable');
  });

  it('should give no hint when the text matches nothing', () => {
    expect(errorRemedyOf('Product 42 has no EAN')).toBeNull();
  });

  it('should not read a bare number or a loose word as a status', () => {
    expect(errorRemedyOf('Cannot set quantity 500 for offer 503')).toBeNull();
    expect(errorRemedyOf('Variant 401 is not allowed in this category')).toBeNull();
    expect(errorRemedyOf('You have no permission field set')).toBeNull();
  });

  it('should read the common status phrasings', () => {
    expect(errorRemedyOf('Request failed with status code 502')).toBe('unavailable');
    expect(errorRemedyOf('HTTP/1.1 504 Gateway Timeout')).toBe('unavailable');
  });
});

describe('missingPermissionOf', () => {
  it('should read the label and code when the error names a withheld permission', () => {
    expect(missingPermissionOf('Job failed: Missing permission: Płatności (payments). Shoper API returned HTTP 403')).toEqual({
      label: 'Płatności',
      code: 'payments',
    });
  });

  it('should return null when the error names no permission', () => {
    expect(missingPermissionOf('Shoper API returned HTTP 403: insufficient_scope')).toBeNull();
  });
});
