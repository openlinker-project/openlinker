/**
 * Per-role /auth/me payloads. Permission sets are read from libs/core role.types.ts at run time so
 * they cannot drift from the real ones (the file is the single source of truth, see its header).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../libs/core/src/users/domain/types/role.types.ts'), 'utf8');
const strings = (s) => [...s.matchAll(/'([a-z-]+:[a-z-]+)'/g)].map((m) => m[1]);
const all = strings(src.slice(src.indexOf('PermissionValues = ['), src.indexOf('] as const', src.indexOf('PermissionValues = ['))));
const block = (role) => {
  const m = src.match(new RegExp(`\\n  ${role}: \\[([^\\]]*)\\]`));
  return m ? strings(m[1]) : [];
};

export const PERMISSIONS = { admin: all, operator: block('operator'), viewer: block('viewer'), packer: block('packer') };
export const NAMES = { packer: 'Tomasz N.', operator: 'Marta K.', admin: 'Admin', viewer: 'Podglad' };

export const me = (role) => ({
  id: role === 'packer' ? 'u1' : 'u9', username: NAMES[role], email: `${role}@example.test`, role, permissions: PERMISSIONS[role],
  analyticsConsent: false, packStationLabel: null, mustChangePassword: false,
});
