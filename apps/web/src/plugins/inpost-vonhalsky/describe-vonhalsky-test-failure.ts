/**
 * Describe a failed InPost Von Halsky connection test
 *
 * One sentence per cause, each saying what to fix in the InPost Merchant
 * Portal or in the connection.
 *
 * A refused organization is `misconfigured` with status 403. `misconfigured`
 * without a status means that the tester called nobody, because a stored
 * setting or key is missing.
 *
 * `failed` is a fault inside OpenLinker, so the host words it and shows the
 * technical detail.
 *
 * @module plugins/inpost-vonhalsky
 */
import { interpolate } from '../../shared/i18n';
import type { ConnectionTestFailure } from '../../shared/plugins';
import { getVonHalskyMessages } from './messages';

export function describeVonHalskyTestFailure(result: ConnectionTestFailure): string | null {
  const copy = getVonHalskyMessages().testFailure;
  switch (result.outcome) {
    case 'unauthorized':
      return copy.keys;
    case 'misconfigured':
      return result.status === 403 ? copy.organization : copy.settings;
    case 'missing-permissions': {
      const scopes = (result.permissions?.missing ?? []).map((finding) => finding.code).join(', ');
      return scopes === '' ? copy.allScopes : interpolate(copy.scopes, { scopes });
    }
    case 'unreachable':
    case 'timeout':
      return copy.noAnswer;
    case 'unexpected-status':
      return result.status === undefined
        ? copy.unknown
        : interpolate(isPermanent(result.status) ? copy.statusRefused : copy.status, {
            status: String(result.status),
          });
    default:
      return null;
  }
}

/** A refusal of the request itself: the same test gets the same answer again. */
function isPermanent(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429;
}
