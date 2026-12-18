/**
 * Furgonetka Credentials Policy
 *
 * The stored blob must carry both tokens, a parseable expiry and the app's
 * client id + secret (the refresh authenticates with them). Shared by the
 * credentials shape validator and the client builder.
 *
 * @module libs/integrations/furgonetka/src/domain/policies
 */
const STRING_FIELDS = ['accessToken', 'refreshToken', 'clientId', 'clientSecret', 'expiresAt'] as const;

/** The names of the fields that are missing or unusable; empty when the blob is complete. */
export function findFurgonetkaCredentialIssues(raw: Readonly<Record<string, unknown>>): string[] {
  const missing: string[] = STRING_FIELDS.filter(
    (field) => typeof raw[field] !== 'string' || (raw[field] as string).trim().length === 0,
  );
  if (!missing.includes('expiresAt') && !Number.isFinite(Date.parse(raw.expiresAt as string))) {
    missing.push('expiresAt');
  }
  return missing;
}

