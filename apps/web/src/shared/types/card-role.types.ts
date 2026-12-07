/**
 * The role a status card is rendered for
 *
 * The label card and the sales document card both decide which actions a
 * person may take. They read the session's role through this one closed union
 * so a role added later fails the exhaustive switches instead of falling into
 * a default arm.
 *
 * @module apps/web/src/shared/types
 */
export const CardRoleValues = ['packer', 'operator', 'viewer', 'admin'] as const;
export type CardRole = (typeof CardRoleValues)[number];

/** Operators and admins run the office actions; a packer and a viewer do not. */
export function isOfficeRole(role: CardRole): boolean {
  return role === 'operator' || role === 'admin';
}

/** Coerces a session role string. An unrecognised role gets the least access. */
export function toCardRole(role: string | null | undefined): CardRole {
  return (CardRoleValues as readonly string[]).includes(role ?? '')
    ? (role as CardRole)
    : 'viewer';
}
