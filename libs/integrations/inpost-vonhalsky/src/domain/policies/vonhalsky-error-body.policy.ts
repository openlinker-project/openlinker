/**
 * InPost Von Halsky Error Body Policy
 *
 * InPost answers errors in several shapes. This reads each one into
 * `VonHalskyErrorBody` and turns it into text for an operator:
 *
 *   - token service: `{ "error": "invalid_client" }`
 *   - gateway: `{ "timestamp", "message", "status" }`
 *   - API: `{ "errorCode", "errorMessage", "details": [{ "field", "detail" }] }`
 *   - no body at all, or a body that is not JSON (a firewall page)
 *
 * The text ends up in job errors and logs, so emails and long digit runs
 * (phone numbers, tax ids) are masked, its length is bounded, and a raw body
 * is never quoted.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyErrorBody, VonHalskyErrorDetail } from '../types/vonhalsky-api.types';

const MAX_DETAILS = 5;
const MAX_TEXT_LENGTH = 300;
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const LONG_DIGITS_PATTERN = /\+?\d(?:[ -]?\d){8,}/g;

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readDetails(value: unknown): VonHalskyErrorDetail[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry: unknown) => {
    const row = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const detail = readText(row.detail);
    return detail === null ? [] : [{ field: readText(row.field), detail }];
  });
}

export function parseVonHalskyErrorBody(text: string): VonHalskyErrorBody {
  if (text.trim().length === 0) {
    return { code: null, message: null, details: [], empty: true };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const source = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  return {
    code: readText(source.errorCode) ?? readText(source.error),
    message: readText(source.errorMessage) ?? readText(source.message),
    details: readDetails(source.details),
    empty: false,
  };
}

/** Masks what could identify a buyer, and bounds the length. */
export function maskVonHalskyText(text: string): string {
  const masked = text
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(LONG_DIGITS_PATTERN, '[redacted-number]');
  return masked.length > MAX_TEXT_LENGTH ? `${masked.slice(0, MAX_TEXT_LENGTH)}...` : masked;
}

/** One line for an operator, or '' when the body said nothing. */
export function describeVonHalskyErrorBody(body: VonHalskyErrorBody): string {
  const head = [body.code, body.message].filter((part): part is string => part !== null).join(' - ');
  const details = body.details
    .slice(0, MAX_DETAILS)
    .map(({ field, detail }) => maskVonHalskyText(field === null ? detail : `${field}: ${detail}`));
  const hidden = body.details.length - details.length;
  if (hidden > 0) {
    details.push(`and ${hidden} more`);
  }
  return [maskVonHalskyText(head), details.join('; ')].filter((part) => part.length > 0).join(' | ');
}
