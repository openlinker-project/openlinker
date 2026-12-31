/**
 * InPost Von Halsky Credentials Policy
 *
 * Reads the stored blob. The credentials shape validator and the client
 * builder share it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyCredentials } from '../types/vonhalsky-credentials.types';

const REQUIRED_FIELDS = ['clientId', 'clientSecret'] as const;

function readText(raw: unknown, field: string): string {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)[field] : null;
  return typeof value === 'string' ? value.trim() : '';
}

/** The names of the fields that are missing or blank. Never their values. */
export function findVonHalskyCredentialIssues(raw: unknown): string[] {
  return REQUIRED_FIELDS.filter((field) => readText(raw, field).length === 0);
}

/** Call only when {@link findVonHalskyCredentialIssues} found nothing. */
export function readVonHalskyCredentials(raw: unknown): VonHalskyCredentials {
  return { clientId: readText(raw, 'clientId'), clientSecret: readText(raw, 'clientSecret') };
}
