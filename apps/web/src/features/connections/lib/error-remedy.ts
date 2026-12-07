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

// Order matters: a 401 body often also says "forbidden" or "access".
const RULES: readonly [ErrorRemedy, RegExp][] = [
  ['auth', /\b401\b|unauthori[sz]ed|invalid[_ ]?(access[_ ]?)?token|token is invalid|token expired|expired token/i],
  ['permission', /\b403\b|forbidden|insufficient[_ ]scope|not allowed|permission/i],
  ['rateLimit', /\b429\b|rate[ -]?limit|too many requests/i],
  ['unavailable', /\b50[0-4]\b|timed? ?out|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|unavailable/i],
];

export function errorRemedyOf(message: string): ErrorRemedy | null {
  return RULES.find(([, pattern]) => pattern.test(message))?.[0] ?? null;
}
