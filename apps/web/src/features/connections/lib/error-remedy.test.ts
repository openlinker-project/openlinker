import { describe, expect, it } from 'vitest';
import { errorRemedyOf } from './error-remedy';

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
});
