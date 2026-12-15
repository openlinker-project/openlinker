import { afterEach, describe, expect, it } from 'vitest';
import {
  clearOAuthReauth,
  peekOAuthReauth,
  readOAuthReauthReturn,
  rememberOAuthReauth,
} from './oauth-reauth-return';

describe('oauth-reauth-return (#4569)', () => {
  afterEach(() => sessionStorage.clear());

  it('should hand the remembered connection only to the same platform callback', () => {
    rememberOAuthReauth({ connectionId: 'conn-1', platformType: 'allegro', state: 'st-1' });

    expect(peekOAuthReauth('shopify', 'st-1')).toBeNull();
    expect(peekOAuthReauth('allegro', 'st-1')).toBe('conn-1');
    expect(peekOAuthReauth('allegro', 'st-1')).toBe('conn-1');
    clearOAuthReauth();
    expect(peekOAuthReauth('allegro', 'st-1')).toBeNull();
  });

  it('should not hand a remembered connection to a callback of another login', () => {
    rememberOAuthReauth({ connectionId: 'conn-1', platformType: 'allegro', state: 'st-1' });

    expect(peekOAuthReauth('allegro', 'st-2')).toBeNull();
    expect(peekOAuthReauth('allegro', null)).toBeNull();
  });

  it('should treat an unreadable stored value as no re-authentication', () => {
    sessionStorage.setItem('openlinker.oauthReauth', '{not json');

    expect(peekOAuthReauth('allegro', 'st-1')).toBeNull();
  });

  it('should read only a known outcome from history state', () => {
    expect(readOAuthReauthReturn({ oauthReauth: { outcome: 'cancelled' } })).toEqual({ outcome: 'cancelled' });
    expect(readOAuthReauthReturn({ oauthReauth: { outcome: 'failed', message: 'x' } })).toEqual({
      outcome: 'failed',
      message: 'x',
    });
    expect(readOAuthReauthReturn({ oauthReauth: { outcome: 'exploded' } })).toBeNull();
    expect(readOAuthReauthReturn(null)).toBeNull();
    expect(readOAuthReauthReturn({ focusField: 'credentials' })).toBeNull();
  });
});
