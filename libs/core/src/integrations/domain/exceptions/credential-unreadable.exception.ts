/**
 * Credential Unreadable Exception
 *
 * Domain exception thrown when a stored credential exists but cannot be
 * decrypted or parsed (a rotated encryption key, a corrupted row). Kept apart
 * from an infrastructure failure so a caller can ask the operator to enter
 * the credential again instead of reporting a server error (#4569).
 *
 * @module libs/core/src/integrations/domain/exceptions
 */
export class CredentialUnreadableException extends Error {
  constructor(public readonly ref: string, cause: unknown) {
    super(`Credential unreadable: ${ref} (${cause instanceof Error ? cause.message : String(cause)})`);
    this.name = 'CredentialUnreadableException';
    Error.captureStackTrace(this, this.constructor);
  }
}
