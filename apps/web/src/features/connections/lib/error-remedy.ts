/**
 * What to do about a recurring job error (#4451)
 *
 * Job errors arrive as the platform's own English text. This picks the kind of
 * fix the text points at, so the Health tab can say what to do next under it.
 * A text that matches nothing gets no hint rather than a guess.
 *
 * @module apps/web/src/features/connections/lib
 */

export const ErrorRemedyValues = ['auth', 'permission', 'rateLimit', 'unavailable'] as const;
export type ErrorRemedy = (typeof ErrorRemedyValues)[number];

// A bare number is no evidence (an id, a quantity), so a code counts only when
// the text says it is a status: "HTTP 401", "status 503", "(429)".
const status = (codes: string): string => `\\b(?:HTTP(?:\\/\\d(?:\\.\\d)?)?|status(?: code)?)\\W{0,3}(?:${codes})\\b|\\((?:${codes})\\)`;

// Order matters: a 401 body often also says "forbidden" or "access".
const RULES: readonly [ErrorRemedy, RegExp][] = [
  ['auth', new RegExp(`${status('401')}|unauthori[sz]ed|invalid[_ ]?(?:access[_ ]?)?token|token is invalid|token expired|expired token`, 'i')],
  ['permission', new RegExp(`${status('403')}|forbidden|insufficient[_ ]scope|permission denied|access denied`, 'i')],
  ['rateLimit', new RegExp(`${status('429')}|rate[ -]?limit|too many requests`, 'i')],
  ['unavailable', new RegExp(`${status('50[0-4]')}|timed out|timeout of \\d+ ?ms|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|service unavailable`, 'i')],
];

export function errorRemedyOf(message: string): ErrorRemedy | null {
  return RULES.find(([, pattern]) => pattern.test(message))?.[0] ?? null;
}

/**
 * The permission a runtime error names, when an adapter wrote it in core's
 * `missingPermissionErrorText` form (#4459): "Missing permission: <label> (<code>)".
 * Mirrors core's `parseMissingPermissionErrorText`; apps/web cannot import core (#591).
 */
export function missingPermissionOf(message: string): { label: string; code: string } | null {
  const m = /Missing permission: (.+?) \(([^()]+)\)/.exec(message);
  return m === null ? null : { label: m[1], code: m[2] };
}
