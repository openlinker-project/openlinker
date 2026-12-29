/**
 * InPost Von Halsky Connection Tester
 *
 * Logs in and reads one order of the configured organization. InPost offers no
 * read of the organization itself for this login. The order is thrown away and
 * never reaches the result.
 *
 * The token store is new for every test, so a token from an earlier login
 * cannot hide a secret that no longer works. Reads are not repeated, because an
 * operator waits for the answer.
 *
 * The probe needs `api:orders:read`, so a missing one always fails the test.
 * The offer scopes are not probed, and a write scope shows only on a write.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  buildPermissionReport,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type RequiredPermission,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyConfigException } from '../../domain/exceptions/vonhalsky-config.exception';
import { VonHalskyMissingScopeException } from '../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyNetworkException } from '../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyOrganizationAccessException } from '../../domain/exceptions/vonhalsky-organization-access.exception';
import { createVonHalskyTokenStore } from '../http/vonhalsky-access-token.provider';
import { buildVonHalskyClient } from '../http/vonhalsky-client.builder';
import { vonHalskyOrganizationPath } from '../http/vonhalsky-http-client.interface';

/** No capability is named: a capability that is off would make a missing scope optional. */
const PROBED_SCOPE: RequiredPermission = {
  code: 'api:orders:read',
  label: 'api:orders:read',
  access: 'read',
  capabilities: [],
};

const UNCHECKED: readonly UncheckedPermission[] = [
  { kind: 'write-access', label: 'api:offers:write, api:orders:write' },
];

export class VonHalskyConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(private readonly http: HttpTransportFactoryPort) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const { client, config } = await buildVonHalskyClient(
        connection,
        credentialsResolver,
        this.http.forConnection(connection),
        createVonHalskyTokenStore(),
        { readRetryDelaysMs: [] },
      );
      await client.get(vonHalskyOrganizationPath(config.organizationId, '/orders'), { limit: 1 });
      return withPermissionReport(
        {
          success: true,
          status: 200,
          outcome: 'ok',
          message: 'OK - InPost Von Halsky accepted the login and the organization',
          latencyMs: Date.now() - startedAt,
        },
        reportScope(connection, true),
      );
    } catch (error) {
      return describeFailure(error, connection, Date.now() - startedAt);
    }
  }
}

function reportScope(
  connection: Connection,
  granted: boolean,
): ReturnType<typeof buildPermissionReport> {
  return buildPermissionReport([PROBED_SCOPE], connection.enabledCapabilities, () => granted, UNCHECKED);
}

function describeFailure(
  error: unknown,
  connection: Connection,
  latencyMs: number,
): ConnectionTestResult {
  const failed = { success: false, latencyMs };
  if (error instanceof VonHalskyAuthenticationException) {
    return {
      ...failed,
      status: 401,
      outcome: 'unauthorized',
      message:
        `${error.message}. Check both values. InPost shows a secret once, so a lost secret ` +
        'needs a new application',
    };
  }
  if (error instanceof VonHalskyMissingScopeException) {
    const result: ConnectionTestResult = {
      ...failed,
      outcome: 'missing-permissions',
      message: error.message,
    };
    // Without a named scope the login itself was refused, so there is nothing to list.
    return error.scope === null
      ? result
      : withPermissionReport({ ...result, status: 403 }, reportScope(connection, false));
  }
  if (error instanceof VonHalskyOrganizationAccessException) {
    return { ...failed, status: 403, outcome: 'misconfigured', message: error.message };
  }
  if (error instanceof VonHalskyConfigException) {
    return { ...failed, outcome: 'misconfigured', message: error.message };
  }
  if (error instanceof VonHalskyApiException) {
    return {
      ...failed,
      status: error.statusCode,
      outcome: 'unexpected-status',
      message: error.message,
    };
  }
  if (error instanceof VonHalskyNetworkException) {
    return {
      ...failed,
      outcome: error.timedOut ? 'timeout' : 'unreachable',
      message: error.message,
    };
  }
  return {
    ...failed,
    outcome: 'failed',
    message: error instanceof Error ? error.message : 'InPost Von Halsky connection test failed',
  };
}
