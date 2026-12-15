/**
 * Shoper Connection Tester Adapter
 *
 * Implements `ConnectionTesterPort` for Shoper. Probes
 * `GET /webapi/rest/application-config` with the stored Bearer token
 * (SPIKE-3638: cheap, always available, needs no area-specific scope), so a
 * pass means "the host is a Shoper shop and the token is valid".
 *
 * Once the token works it names every area the enabled capabilities need and
 * the token lacks (#4459). Shoper lists no granted areas, so it probes
 * `GET /<resource>?limit=1` once per applicable area in
 * `SHOPER_REQUIRED_PERMISSIONS`, in parallel through the shop's paced bucket;
 * `403 insufficient_scope` means the area is not granted. Any other failure of
 * a probe fails the whole test with its usual outcome rather than being read
 * as a missing area. Write level cannot be checked without changing data, so
 * it is reported as unchecked. Read-only: the tester never writes.
 *
 * The `application-config` 2xx body is asserted to look like it, so a host
 * that merely answers 200 (parked domain, catch-all page) does not pass.
 *
 * Never throws: every failure becomes a `ConnectionTestResult` with
 * `success: false`. Unexpected failures are logged at warn level. The token is
 * never logged or returned.
 *
 * Single attempt - a retry would mask real latency and make auth failures
 * harder to diagnose.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  selectRequiredPermissions,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import type { ConnectionRateLimit } from '@openlinker/shared/rate-limit';

import {
  SHOPER_CONNECTION_TEST_PATH,
  SHOPER_REQUIRED_PERMISSIONS,
  SHOPER_WRITING_CAPABILITIES,
} from '../../shoper.constants';
import { ShoperApiError } from '../../domain/exceptions/shoper-api.error';
import { ShoperNetworkError } from '../../domain/exceptions/shoper-network.error';
import { parseShoperBaseUrl } from '../../domain/policies/shoper-base-url.policy';
import { buildShoperRateLimitBucketKey } from '../../domain/policies/shoper-rate-limit-bucket.policy';
import type { ShoperApplicationConfig } from '../../domain/types/shoper-api.types';
import type { ShoperCredentials } from '../../domain/types/shoper-credentials.types';
import { ShoperHttpClient } from '../http/shoper-http-client';

export class ShoperConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(ShoperConnectionTesterAdapter.name);

  constructor(
    private readonly http: HttpTransportFactoryPort,
    // The manifest's `defaultRateLimit`, passed in by `shoper-plugin.ts` rather
    // than imported back from it, which would be a module-load cycle.
    private readonly defaultRateLimit?: ConnectionRateLimit,
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const elapsed = (): number => Date.now() - startedAt;

    try {
      const base = parseShoperBaseUrl((connection.config ?? {}).baseUrl);
      if (!base.ok) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: `Invalid connection config: ${base.issues.join('; ')}`,
          latencyMs: elapsed(),
        };
      }

      if (!connection.credentialsRef) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Connection has no stored credentials',
          latencyMs: elapsed(),
        };
      }

      const credentials = await credentialsResolver.get<ShoperCredentials>(
        connection.credentialsRef
      );
      if (typeof credentials.token !== 'string' || credentials.token.trim().length === 0) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Stored credentials have no API token',
          latencyMs: elapsed(),
        };
      }

      // Connection-bound outbound transport (#1810): "Test connection" is
      // operator-triggered and repeatable, so it goes through the same rate
      // limiter as every other call site, not a bare fetch.
      const client = new ShoperHttpClient(
        { host: base.host, token: credentials.token },
        this.http.forConnection(connection, this.defaultRateLimit, {
          // The shop's shared bucket: a test on one connection must queue
          // behind live traffic another connection sends to the same shop.
          bucketKey: buildShoperRateLimitBucketKey(base.host),
        })
      );
      const response = await client.get<Partial<ShoperApplicationConfig>>(
        SHOPER_CONNECTION_TEST_PATH
      );
      if (!looksLikeApplicationConfig(response.data)) {
        return {
          success: false,
          status: response.status,
          outcome: 'misconfigured',
          message: 'The host answered, but not like a Shoper REST API - verify the shop host name',
          latencyMs: elapsed(),
        };
      }

      const enabled = connection.enabledCapabilities;
      const applicable = selectRequiredPermissions(SHOPER_REQUIRED_PERMISSIONS, enabled);
      const denied = new Set(
        (await Promise.all(applicable.map((p) => probeArea(client, p.code)))).filter(
          (code): code is string => code !== null
        )
      );
      const writes =
        enabled === undefined ||
        enabled.length === 0 ||
        SHOPER_WRITING_CAPABILITIES.some((c) => enabled.includes(c));
      const unchecked: UncheckedPermission[] = writes
        ? [{ kind: 'write-access', label: 'dodawanie/edycja' }]
        : [];

      return withPermissionReport(
        { success: true, status: response.status, message: 'OK', latencyMs: elapsed() },
        buildPermissionReport(
          SHOPER_REQUIRED_PERMISSIONS,
          enabled,
          (p) => !denied.has(p.code),
          unchecked
        )
      );
    } catch (error) {
      return this.toFailure(error, connection.id, elapsed());
    }
  }

  private toFailure(error: unknown, connectionId: string, latencyMs: number): ConnectionTestResult {
    if (error instanceof ShoperApiError) {
      const { statusCode } = error;
      if (statusCode === 401) {
        return {
          success: false,
          status: statusCode,
          message:
            'Shoper rejected the API token - check that it is correct and has not been revoked',
          latencyMs,
        };
      }
      if (statusCode === 403) {
        return {
          success: false,
          status: statusCode,
          message:
            'Shoper refused the request (HTTP 403). This check needs no special area, so verify ' +
            'in the shop admin panel that the integration is active and not restricted',
          latencyMs,
        };
      }
      if (statusCode === 404) {
        return {
          success: false,
          status: statusCode,
          message: 'Shoper REST API not found - verify the shop host name',
          latencyMs,
        };
      }
      this.logger.warn('Shoper connection test failed', {
        connectionId,
        status: statusCode,
        error: error.message,
      });
      return {
        success: false,
        status: statusCode,
        message:
          statusCode >= 500
            ? `Shoper returned an unexpected error (HTTP ${statusCode})`
            : `Shoper returned HTTP ${statusCode}`,
        latencyMs,
      };
    }

    if (error instanceof ShoperNetworkError) {
      this.logger.warn('Shoper connection test failed', { connectionId, error: error.message });
      return {
        success: false,
        outcome: error.timedOut ? 'timeout' : 'unreachable',
        message: error.timedOut
          ? 'Shoper connection test timed out - the shop did not respond in time'
          : error.originalError?.message ?? error.message,
        latencyMs,
      };
    }

    const message = error instanceof Error ? error.message : 'Shoper connection test failed';
    this.logger.warn('Shoper connection test failed unexpectedly', {
      connectionId,
      error: message,
    });
    return { success: false, message, latencyMs };
  }
}

/**
 * Reads one row of an area's resource. Returns the code when Shoper refuses it
 * for a missing area; rethrows anything else, which fails the whole test.
 */
async function probeArea(client: ShoperHttpClient, code: string): Promise<string | null> {
  try {
    await client.get<unknown>(`/${code}`, { limit: 1 });
    return null;
  } catch (error) {
    if (
      error instanceof ShoperApiError &&
      error.statusCode === 403 &&
      error.errorCode === 'insufficient_scope'
    ) {
      return code;
    }
    throw error;
  }
}

/** `application-config` always carries the shop's default language; a stand-in page does not. */
function looksLikeApplicationConfig(data: unknown): data is ShoperApplicationConfig {
  return (
    typeof data === 'object' &&
    data !== null &&
    typeof (data as Partial<ShoperApplicationConfig>).default_language_name === 'string'
  );
}
