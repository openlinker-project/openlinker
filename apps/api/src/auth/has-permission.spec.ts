import type { AuthenticatedUser } from './auth.types';
import { hasPermission } from './has-permission';

const as = (role: string): AuthenticatedUser => ({ id: 'u-1', username: 'u', role }) as AuthenticatedUser;

describe('hasPermission', () => {
  it('should follow the permissions of the role', () => {
    expect(hasPermission(as('operator'), 'orders:write')).toBe(true);
    expect(hasPermission(as('viewer'), 'orders:write')).toBe(false);
  });

  it('should refuse when there is no user or the role is unknown', () => {
    expect(hasPermission(undefined, 'orders:write')).toBe(false);
    expect(hasPermission(as('supervisor'), 'orders:write')).toBe(false);
  });
});
