/**
 * Furgonetka Error Body Policy
 *
 * Normalises both error shapes Furgonetka answers with into one list, and
 * recognises the company-authentication refusal. A wrong `X-Company-Id` and a
 * dead token answer the same 401 `access_denied`; only the message tells them
 * apart (sandbox, 2026-12-07).
 *
 * @module libs/integrations/furgonetka/src/domain/policies
 */
import type { FurgonetkaApiError } from '../types/furgonetka-api.types';

const COMPANY_AUTH_MESSAGE = 'error company authentication';

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toError(value: unknown): FurgonetkaApiError | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const error = {
    path: asText(record.path),
    message: asText(record.message),
    details: typeof record.details === 'string' ? record.details : JSON.stringify(record.details ?? ''),
    code: asText(record.code),
  };
  return error.message.length > 0 || error.code.length > 0 ? error : null;
}

/** The errors in a Furgonetka error body; empty for an unreadable or empty body. */
export function parseFurgonetkaErrors(text: string): FurgonetkaApiError[] {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof body !== 'object' || body === null) {
    return [];
  }
  const list = (body as { errors?: unknown }).errors;
  if (Array.isArray(list)) {
    return list.map(toError).filter((error): error is FurgonetkaApiError => error !== null);
  }
  const single = toError(body);
  return single === null ? [] : [single];
}

export function isFurgonetkaCompanyAuthRefusal(errors: readonly FurgonetkaApiError[]): boolean {
  return errors.some((error) => error.message.trim().toLowerCase() === COMPANY_AUTH_MESSAGE);
}

/** One line for an exception message: Furgonetka's own messages, with their paths. */
export function describeFurgonetkaErrors(errors: readonly FurgonetkaApiError[]): string {
  return errors
    .map((error) => (error.path.length > 0 ? `${error.path}: ${error.message}` : error.message))
    .filter((line) => line.length > 0)
    .join('; ');
}
