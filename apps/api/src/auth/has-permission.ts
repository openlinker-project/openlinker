/**
 * Permission check for response redaction (#1826)
 *
 * Decides what a response discloses to the signed-in user. It does not authorize
 * a route: that is `@Roles`.
 *
 * @module apps/api/src/auth
 */
import { ROLE_PERMISSIONS } from '@openlinker/core/users';
import type { Permission } from '@openlinker/core/users';

import type { AuthenticatedUser } from './auth.types';

/**
 * Closed when there is no user or the role is unknown: `user.role` arrives
 * verbatim off the JWT, so an unrecognised one indexes to `undefined`.
 */
export function hasPermission(user: AuthenticatedUser | undefined, permission: Permission): boolean {
  const permissions = user ? ROLE_PERMISSIONS[user.role] : undefined;
  return permissions?.includes(permission) ?? false;
}
