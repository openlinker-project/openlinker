/**
 * Tests for the wording of a failed InPost Von Halsky connection test. The
 * results are the ones the API plugin's tester returns for each cause.
 */
import { describe, expect, it } from 'vitest';
import type { ConnectionTestResult } from '../../features/connections';
import { loadMessages } from '../../shared/i18n';
import { setActiveLocale } from '../../shared/i18n/active-locale';
import { describeVonHalskyTestFailure } from './describe-vonhalsky-test-failure';

const PROVIDER_TEXT = 'CONSTRAINT_VIOLATION - musi być mniejsze lub równe 30';

const failed = (result: Partial<ConnectionTestResult>): ConnectionTestResult => ({
  success: false,
  message: PROVIDER_TEXT,
  latencyMs: 10,
  ...result,
});

const MISSING_SCOPE = failed({
  outcome: 'missing-permissions',
  status: 403,
  permissions: {
    missing: [{ code: 'api:orders:read', label: 'api:orders:read', access: 'read' }],
    optional: [],
    unchecked: [],
  },
});

const CAUSES: ReadonlyArray<[string, ConnectionTestResult, RegExp]> = [
  ['a wrong secret', failed({ outcome: 'unauthorized', status: 401 }), /create a new application/],
  ['a wrong organization', failed({ outcome: 'misconfigured', status: 403 }), /If it is different, add a new connection/],
  ['an incomplete connection', failed({ outcome: 'misconfigured' }), /fill them in/],
  ['a missing permission', MISSING_SCOPE, /api:orders:read/],
  ['a login that refuses the permissions', failed({ outcome: 'missing-permissions' }), /all five permissions/],
  ['no answer', failed({ outcome: 'timeout' }), /did not answer/],
  ['an unreachable service', failed({ outcome: 'unreachable' }), /did not answer/],
  ['a refusal without a status', failed({ outcome: 'unexpected-status' }), /does not understand/],
  ['a permanent refusal', failed({ outcome: 'unexpected-status', status: 404 }), /HTTP 404.*add a new connection/],
  ['too many requests', failed({ outcome: 'unexpected-status', status: 429 }), /HTTP 429.*Test again in a few minutes/],
  ['a server error', failed({ outcome: 'unexpected-status', status: 503 }), /HTTP 503.*Test again in a few minutes/],
];

describe('describeVonHalskyTestFailure', () => {
  it.each(CAUSES)('should say what to fix after %s, without provider text', (_name, result, advice) => {
    const sentence = describeVonHalskyTestFailure(result);
    expect(sentence).toMatch(advice);
    expect(sentence).not.toContain(PROVIDER_TEXT);
  });

  it('should tell a wrong secret, a wrong organization and missing permissions apart', () => {
    const [secret, organization, , permission] = CAUSES.map(([, result]) => describeVonHalskyTestFailure(result));
    expect(new Set([secret, organization, permission]).size).toBe(3);
  });

  it('should answer in Polish when Polish is active', async () => {
    await loadMessages('pl');
    setActiveLocale('pl');
    expect(describeVonHalskyTestFailure(MISSING_SCOPE)).toMatch(/nie ma uprawnienia api:orders:read/);
  });

  it('should leave an outcome that InPost cannot cause to the host', () => {
    expect(describeVonHalskyTestFailure(failed({ outcome: 'unsupported' }))).toBeNull();
    expect(describeVonHalskyTestFailure(failed({ outcome: 'failed' }))).toBeNull();
  });
});
