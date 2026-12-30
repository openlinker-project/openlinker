/**
 * Connection Test Types
 *
 * Result shape returned by ConnectionTesterPort implementations when probing
 * a live connection. Consumed by the API layer and rendered in the Connection
 * detail page.
 *
 * @module libs/core/src/integrations/domain/types
 */
import type { ConnectionPermissionReport } from './connection-permission.types';

/**
 * What a connection test found, as a code the frontend phrases in the
 * operator's language (#3866). `message` stays the tester's own English detail.
 */
export const ConnectionTestOutcomeValues = [
  /** The connection works. */
  'ok',
  /** The platform refused the credentials (401/403). */
  'unauthorized',
  /** The platform blocked the account the credentials belong to. New credentials do not help. */
  'account-blocked',
  /** The platform could not be reached at all. */
  'unreachable',
  /** The platform did not answer in time. */
  'timeout',
  /** The address answered 404: usually a wrong shop or API address. */
  'not-found',
  /** Required configuration or credentials are missing or invalid. */
  'misconfigured',
  /**
   * The credentials work, but the platform withholds something an enabled
   * capability needs (#4459). `permissions.missing` names each one.
   */
  'missing-permissions',
  /** The platform answered with a status the tester did not expect. */
  'unexpected-status',
  /**
   * The platform itself works, but the OpenLinker module it relies on for
   * writes (e.g. PrestaShop order import) does not answer, so those writes
   * will fail.
   */
  'module-unreachable',
  /** This kind of connection cannot be tested yet. */
  'unsupported',
  /** The test failed in a way the tester could not classify. */
  'failed',
] as const;

export type ConnectionTestOutcome = (typeof ConnectionTestOutcomeValues)[number];

export interface ConnectionTestResult {
  success: boolean;
  /** HTTP status code of the probe request, when one was issued. */
  status?: number;
  /** Human-readable outcome ("OK", "401 Unauthorized", …). Safe to display. */
  message: string;
  /** End-to-end latency of the probe in milliseconds. */
  latencyMs: number;
  /**
   * What the test found, when the tester knows better than the status alone
   * (#3866). Optional so a tester written before it still compiles;
   * {@link resolveConnectionTestOutcome} derives one when it is absent.
   */
  outcome?: ConnectionTestOutcome;
  /**
   * What the platform granted, when the tester can tell (#4459). Absent from a
   * tester that does not check permissions; never an empty stand-in for one.
   */
  permissions?: ConnectionPermissionReport;
}

/**
 * The result for credentials that work, given what the permission check
 * found: a failure naming every missing permission, or a pass that still
 * carries the optional and unchecked findings.
 */
export function withPermissionReport(
  passed: ConnectionTestResult,
  report: ConnectionPermissionReport
): ConnectionTestResult {
  if (report.missing.length === 0) return { ...passed, permissions: report };
  const names = report.missing.map((m) => `${m.code} (${m.access})`).join(', ');
  return {
    ...passed,
    success: false,
    outcome: 'missing-permissions',
    message: `Credentials work, but the platform withholds: ${names}`,
    permissions: report,
  };
}

/**
 * The outcome a result reports, or one derived from its status: the tester's
 * own `outcome` wins, then a success is `ok`, 401/403 `unauthorized`, 404
 * `not-found`, 408/504 `timeout`, any other status `unexpected-status`, and a
 * failure with neither is `failed` - never a guess at a cause the tester did
 * not report.
 */
export function resolveConnectionTestOutcome(result: ConnectionTestResult): ConnectionTestOutcome {
  if (result.outcome !== undefined) return result.outcome;
  if (result.success) return 'ok';
  const { status } = result;
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not-found';
  if (status === 408 || status === 504) return 'timeout';
  if (status !== undefined) return 'unexpected-status';
  return 'failed';
}
