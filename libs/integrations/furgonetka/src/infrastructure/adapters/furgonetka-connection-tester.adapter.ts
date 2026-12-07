/**
 * Furgonetka Connection Tester
 *
 * "Test connection": builds the client the capability adapters use (so the
 * token is refreshed first when it has less than a day left) and reads
 * `GET /account/services`, reporting how many carrier services the account
 * has. Outcomes:
 *   - `ok` with the service count;
 *   - `unauthorized` when the tokens are rejected (authorize again);
 *   - `misconfigured` for a company mismatch (`companyId` names a company the
 *     user does not belong to) or an unusable config / credential blob;
 *   - `unreachable` / `timeout` / `unexpected-status` otherwise.
 * Never throws; goes through the connection-bound transport like every call.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type {
  ConnectionTesterPort,
  ConnectionTestResult,
  CredentialsResolverPort,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaCompanyMismatchException } from '../../domain/exceptions/furgonetka-company-mismatch.exception';
import { FurgonetkaConfigException } from '../../domain/exceptions/furgonetka-config.exception';
import { FurgonetkaNetworkException } from '../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';
import type { FurgonetkaServicesResponse } from '../../domain/types/furgonetka-api.types';
import { buildFurgonetkaClient, type FurgonetkaClientRuntime } from '../http/furgonetka-client.builder';

export class FurgonetkaConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly runtime: FurgonetkaClientRuntime,
  ) {}

  async test(connection: Connection, credentialsResolver: CredentialsResolverPort): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const latencyMs = (): number => Date.now() - startedAt;
    try {
      const { client } = await buildFurgonetkaClient(
        connection,
        credentialsResolver,
        this.http.forConnection(connection),
        this.runtime,
      );
      const reply = await client.get<FurgonetkaServicesResponse>('/account/services');
      const count = reply?.services?.length ?? 0;
      return {
        success: true,
        status: 200,
        outcome: 'ok',
        message: `OK - ${count} carrier service${count === 1 ? '' : 's'} available on the Furgonetka account`,
        latencyMs: latencyMs(),
      };
    } catch (error) {
      return { success: false, latencyMs: latencyMs(), ...describeFailure(error) };
    }
  }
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
