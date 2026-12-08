/**
 * DHL Parcel Polska Connection Tester Adapter
 *
 * Implements `ConnectionTesterPort` in two steps:
 *  1. `getVersion` - takes no credentials, so it proves only that the
 *     environment's endpoint answers.
 *  2. `getPostalCodeServices` - a side-effect-free read BEHIND the auth
 *     boundary, so a wrong key name or password surfaces as fault 100
 *     ("unauthorized") instead of a green test followed by a failed label.
 *
 * Never throws: every failure becomes a UI-safe `ConnectionTestResult`. The
 * messages are built from DHL's fault text and the HTTP status only, never
 * from the request, which carries the credentials.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import type {
  ConnectionTesterPort,
  ConnectionTestOutcome,
  ConnectionTestResult,
  CredentialsResolverPort,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { DhlNetworkException } from '../../domain/exceptions/dhl-network.exception';
import { DhlUnauthorizedException } from '../../domain/exceptions/dhl-unauthorized.exception';
import {
  DhlEnvironmentValues,
  type DhlConnectionConfig,
} from '../../domain/types/dhl-config.types';
import type { DhlCredentials } from '../../domain/types/dhl-credentials.types';
import { DhlSoapClient } from '../http/dhl-soap-client';
import { el } from '../http/dhl-xml';
import { toDhlPostcode } from '../mappers/dhl-shipment.mapper';
import { warsawDate } from '../time/warsaw-time';

/** Any valid Polish postcode works for the auth probe; used when the config has none. */
const FALLBACK_POSTCODE = '00001';

export class DhlConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const config = (connection.config ?? {}) as Partial<DhlConnectionConfig>;
    const environment = config.environment;
    if (typeof environment !== 'string' || !DhlEnvironmentValues.includes(environment)) {
      return this.fail('Connection is missing a valid DHL environment', startedAt, 'misconfigured');
    }
    if (!connection.credentialsRef) {
      return this.fail('Connection has no stored credentials', startedAt, 'misconfigured');
    }

    try {
      const credentials = await credentialsResolver.get<DhlCredentials>(connection.credentialsRef);
      if (!credentials?.username || !credentials?.password) {
        return this.fail('Stored credentials are missing username/password', startedAt, 'misconfigured');
      }
      const client = new DhlSoapClient(
        environment,
        { username: credentials.username, password: credentials.password },
        { maxRetries: 0 },
        this.http.forConnection(connection),
      );

      await client.call('getVersion', '', { auth: 'none', idempotent: true });
      const postcode = config.senderAddress?.postalCode
        ? toDhlPostcode(config.senderAddress.postalCode)
        : FALLBACK_POSTCODE;
      await client.call(
        'getPostalCodeServices',
        el('postCode', postcode) + el('pickupDate', warsawDate(this.now())),
        { idempotent: true },
      );
      return { success: true, message: 'OK', latencyMs: Date.now() - startedAt, outcome: 'ok' };
    } catch (error) {
      if (error instanceof DhlUnauthorizedException) {
        return this.fail(
          'DHL rejected the credentials - check the API key name (case-sensitive) and password',
          startedAt,
          'unauthorized',
        );
      }
      if (error instanceof DhlNetworkException) {
        return this.fail(`DHL could not be reached: ${error.message}`, startedAt, 'unreachable');
      }
      return this.fail(error instanceof Error ? error.message : 'DHL probe failed', startedAt);
    }
  }

  private fail(message: string, startedAt: number, outcome?: ConnectionTestOutcome): ConnectionTestResult {
    return { success: false, message, latencyMs: Date.now() - startedAt, outcome };
  }
}
