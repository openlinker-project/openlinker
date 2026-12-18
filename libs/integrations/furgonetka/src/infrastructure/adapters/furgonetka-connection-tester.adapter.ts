/**
 * Furgonetka Connection Tester
 *
 * "Test connection": builds the client the capability adapters use (so the
 * token is refreshed first when it has less than a day left) and reads
 * `GET /account/services`, then `GET /account/balance`. OAuth has a
 * single scope (`api`), so the permission check (#4459) compares the
 * connection's default carrier services with the account's services, and an
 * empty balance (with no credit left) is reported as unchecked: orders would
 * be refused, but a top-up fixes it without touching the connection. Carrier
 * terms show only as a 409 at order time, so they are always unchecked.
 * Outcomes:
 *   - `ok` with the service count;
 *   - `missing-permissions` when a default service is not on the account;
 *   - `unauthorized` when the tokens are rejected (authorize again);
 *   - `misconfigured` for a company mismatch (`companyId` names a company the
 *     user does not belong to) or an unusable config / credential blob;
 *   - `unreachable` / `timeout` / `unexpected-status` otherwise.
 * Never throws; goes through the connection-bound transport like every call.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import {
  buildPermissionReport,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type RequiredPermission,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaCompanyMismatchException } from '../../domain/exceptions/furgonetka-company-mismatch.exception';
import { FurgonetkaConfigException } from '../../domain/exceptions/furgonetka-config.exception';
import { FurgonetkaNetworkException } from '../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';
import type { FurgonetkaBalanceResponse } from '../../domain/types/furgonetka-api.types';
import type { FurgonetkaConnectionConfig } from '../../domain/types/furgonetka-config.types';
import type {
  FurgonetkaAccountService,
  FurgonetkaAccountServicesResponse,
} from '../../domain/types/furgonetka-shipping.types';
import { buildFurgonetkaClient, type FurgonetkaClientRuntime } from '../http/furgonetka-client.builder';
import { findAccountService, isShippingService } from '../mappers/furgonetka-shipping.mapper';

/**
 * The permissions a Furgonetka connection needs: each default carrier service
 * it names must be a carrier service on the account. The list depends on the
 * config, so it is built per connection; nothing is required when no default
 * is set (the routing rule names the service instead).
 */
export function furgonetkaRequiredPermissions(config: FurgonetkaConnectionConfig): RequiredPermission[] {
  const wanted = [config.defaultServices?.kurier, config.defaultServices?.pickup].filter(
    (code): code is string => typeof code === 'string' && code.length > 0,
  );
  return [...new Set(wanted)].map((code) => ({
    code,
    label: code,
    access: 'write',
    capabilities: ['ShippingProviderManager'],
  }));
}

/** Carrier regulations are accepted in the Furgonetka panel and show only as a 409 at order time. */
const ALWAYS_UNCHECKED: readonly UncheckedPermission[] = [{ kind: 'terms-acceptance' }];

export class FurgonetkaConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly runtime: FurgonetkaClientRuntime,
  ) {}

  async test(connection: Connection, credentialsResolver: CredentialsResolverPort): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const latencyMs = (): number => Date.now() - startedAt;
    try {
      const { client, config } = await buildFurgonetkaClient(
        connection,
        credentialsResolver,
        this.http.forConnection(connection),
        this.runtime,
      );
      // Sequential on purpose: refresh tokens rotate, so two parallel 401s would race two refreshes.
      const servicesReply = await client.get<FurgonetkaAccountServicesResponse>('/account/services');
      const balance = await client.get<FurgonetkaBalanceResponse>('/account/balance?items=1');
      const services = servicesReply?.services ?? [];
      const count = services.length;
      const unchecked: readonly UncheckedPermission[] = hasNoFunds(balance)
        ? [...ALWAYS_UNCHECKED, { kind: 'account-balance' }]
        : ALWAYS_UNCHECKED;
      const report = buildPermissionReport(
        furgonetkaRequiredPermissions(config),
        connection.enabledCapabilities,
        (p) => isUsableService(services, p.code),
        unchecked,
      );
      return withPermissionReport(
        {
          success: true,
          status: 200,
          outcome: 'ok',
          message: `OK - ${count} carrier service${count === 1 ? '' : 's'} available on the Furgonetka account`,
          latencyMs: latencyMs(),
        },
        report,
      );
    } catch (error) {
      return { success: false, latencyMs: latencyMs(), ...describeFailure(error) };
    }
  }
}

function isUsableService(services: readonly FurgonetkaAccountService[], wanted: string): boolean {
  const service = findAccountService(services, wanted);
  return service !== undefined && isShippingService(service);
}

/** Zero or less on the balance and no credit left to draw on. */
function hasNoFunds(reply: FurgonetkaBalanceResponse | undefined): boolean {
  if (typeof reply?.balance !== 'number') return false;
  const creditLeft = reply.credit_usage?.amount_left ?? 0;
  return reply.balance <= 0 && creditLeft <= 0;
}

function describeFailure(error: unknown): Omit<ConnectionTestResult, 'success' | 'latencyMs'> {
  if (error instanceof FurgonetkaUnauthorizedException) {
    return {
      status: 401,
      outcome: 'unauthorized',
      message: 'Furgonetka rejected the connection tokens - authorize the connection again',
    };
  }
  if (error instanceof FurgonetkaCompanyMismatchException || error instanceof FurgonetkaConfigException) {
    return { outcome: 'misconfigured', message: error.message };
  }
  if (error instanceof FurgonetkaApiException) {
    return { status: error.statusCode, outcome: 'unexpected-status', message: error.message };
  }
  if (error instanceof FurgonetkaNetworkException) {
    return { outcome: /timed out/.test(error.message) ? 'timeout' : 'unreachable', message: error.message };
  }
  return { outcome: 'failed', message: error instanceof Error ? error.message : 'Furgonetka connection test failed' };
}
