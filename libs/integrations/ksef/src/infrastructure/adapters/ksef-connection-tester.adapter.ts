/**
 * KSeF Connection Tester
 *
 * Probes a live KSeF connection by running the real `ksef-token` auth
 * handshake (`challenge → submit-token → poll → redeem`) so OL Admin can show
 * the connection Active (or a clear failure) right after the operator saves
 * their test token. There is no lighter-weight KSeF endpoint that validates a
 * token's authenticity — the handshake IS the cheapest proof a `ksef-token`
 * credential actually authenticates, mirroring `InfaktConnectionTesterAdapter`'s
 * "one cheap authenticated call" posture as closely as this API model allows.
 *
 * Resolves credentials directly and builds a bare `KsefHttpClient` bundle via
 * `createKsefHttpClient` (mirrors `KsefAdapterFactory.createAdapters`'s
 * env/credentials/seller-NIP resolution, but skips the invoicing-specific
 * wiring this probe doesn't need). Registered against
 * `ConnectionTesterRegistryService` at `ksef.publicapi.v2`.
 *
 * `qualified-seal` connections are not constructable until C4 (per
 * `KsefAdapterFactory.resolveAuthMaterial`) — this returns a clear
 * not-yet-supported result rather than attempting a handshake that can't
 * succeed.
 *
 * After the handshake it reads the token's own permission list and fails with
 * `missing-permissions` when one in {@link KSEF_REQUIRED_PERMISSIONS} is absent
 * (#4459). Both reads are queries; nothing is written.
 *
 * SECURITY: never logs the token, challenge, or any redeemed JWT — same
 * posture as `KsefAuthHandshakeService` itself.
 *
 * @module libs/integrations/ksef/src/infrastructure/adapters
 * @see {@link ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  selectRequiredPermissions,
  withPermissionReport,
} from '@openlinker/core/integrations';
import type {
  ConnectionPermissionReport,
  ConnectionTesterPort,
  ConnectionTestResult,
  CredentialsResolverPort,
  RequiredPermission,
  UncheckedPermission,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { createKsefHttpClient } from '../http/ksef-http-client.factory';
import type { IKsefHttpClient } from '../http/ksef-http-client.interface';
import { normalizePlNip } from './nip-checksum';
import { KsefApiException } from '../../domain/exceptions/ksef-api.exception';
import { KsefPermissionDeniedException } from '../../domain/exceptions/ksef-permission-denied.exception';
import { KsefAuthenticationException } from '../../domain/exceptions/ksef-authentication.exception';
import { KsefConfigException } from '../../domain/exceptions/ksef-config.exception';
import { KsefSessionCryptoException } from '../../domain/exceptions/ksef-session-crypto.exception';
import { KsefEnvironmentValues } from '../../domain/types/ksef-connection.types';
import type { KsefConnectionConfig, KsefCredentials } from '../../domain/types/ksef-connection.types';


/**
 * The connection's capabilities, read as Invoicing when none were recorded.
 * This platform does nothing else, so a legacy connection with an empty list
 * is an invoicing one, and its permissions must stay hard failures rather
 * than the optional notes an unknown multi-purpose connection gets (#4539).
 */
function capabilitiesOf(connection: { enabledCapabilities?: readonly string[] }): readonly string[] {
  const recorded = connection.enabledCapabilities ?? [];
  return recorded.length > 0 ? recorded : ['Invoicing'];
}

export class KsefConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(KsefConnectionTesterAdapter.name);

  constructor(private readonly http: HttpTransportFactoryPort) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const config = connection.config as Partial<KsefConnectionConfig> | undefined;
      const env = config?.env;
      if (!env || !KsefEnvironmentValues.includes(env)) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'KSeF connection has no valid environment',
          latencyMs: Date.now() - startedAt,
        };
      }

      if (!connection.credentialsRef) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Connection has no stored credentials',
          latencyMs: Date.now() - startedAt,
        };
      }
      const credentials = await credentialsResolver.get<KsefCredentials>(connection.credentialsRef);
      if (!credentials?.authType || !credentials?.secret) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'KSeF credentials missing authType or secret',
          latencyMs: Date.now() - startedAt,
        };
      }
      if (credentials.authType !== 'ksef-token') {
        return {
          success: false,
          outcome: 'unsupported',
          message: `Connection testing for authType '${credentials.authType}' is not yet supported (qualified-seal deferred)`,
          latencyMs: Date.now() - startedAt,
        };
      }

      const contextNip = typeof config?.seller?.nip === 'string' ? normalizePlNip(config.seller.nip) : '';
      if (!contextNip) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'KSeF connection has no seller NIP configured',
          latencyMs: Date.now() - startedAt,
        };
      }

      const authMaterial = { authType: 'ksef-token' as const, token: credentials.secret, contextNip };
      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other KSeF call
      // site, not a bare globalThis.fetch. No manifest `defaultRateLimit`
      // argument: KSeF ships none (see `ksefAdapterManifest`), and reading it
      // here would import the plugin module the plugin already imports this
      // adapter from — a cycle PrestaShop avoids by injecting the value.
      const fetchImpl = this.http.forConnection(connection);
      const { handshake, httpClient } = createKsefHttpClient({
        connectionId: connection.id,
        env,
        authMaterial,
        fetchImpl,
      });
      await handshake.authenticate(authMaterial);
      const passed: ConnectionTestResult = {
        success: true,
        message: 'KSeF token authenticated successfully',
        latencyMs: Date.now() - startedAt,
      };
      const result = withPermissionReport(
        passed,
        await this.checkPermissions(httpClient, contextNip, credentials.secret, connection),
      );
      return result.outcome === 'missing-permissions'
        ? {
            ...result,
            message:
              `${result.message}. KSeF fixes a token's permissions when it is generated, ` +
              'so generate a new token that has them.',
            latencyMs: Date.now() - startedAt,
          }
        : { ...result, latencyMs: Date.now() - startedAt };
    } catch (error) {
      return this.toFailure(error, Date.now() - startedAt);
    }
  }

  /**
   * DEF-17 / #4459: a token without a needed permission authenticates perfectly
   * well, so the handshake alone told an operator "OK" and the first invoice
   * then failed.
   *
   * A KSeF token carries its OWN permission list, read at
   * `GET /tokens/rev2/{referenceNumber}` (`requestedPermissions`); the reference
   * is the token's first `|`-separated segment. That answer is authoritative.
   * The personal grants query (`POST /permissions/query/personal/grants`, a
   * read) does NOT list a token's permissions - an entity owner's own token
   * came back empty there on KSeF TEST while it issued fine - so it is only the
   * fallback for a secret with no reference or a status read KSeF refused, and
   * only a positive answer from it is trusted: what it does not confirm is
   * reported unchecked, never missing.
   */
  private async checkPermissions(
    httpClient: IKsefHttpClient,
    contextNip: string,
    secret: string,
    connection: Connection,
  ): Promise<ConnectionPermissionReport> {
    const referenceNumber = secret.includes('|') ? secret.split('|')[0].trim() : '';
    if (referenceNumber !== '') {
      try {
        const response = await httpClient.get<TokenStatusResponse>(
          `/tokens/rev2/${encodeURIComponent(referenceNumber)}`,
          { idempotent: true },
        );
        const permissions = response.data?.requestedPermissions;
        if (Array.isArray(permissions)) {
          const granted = new Set(permissions.map((p) => (typeof p === 'string' ? p : (p?.rawCode ?? p?.code))));
          return buildPermissionReport(KSEF_REQUIRED_PERMISSIONS, capabilitiesOf(connection), (p) =>
            granted.has(p.code),
          );
        }
      } catch (error) {
        this.rethrowUnlessRefused(error, 'token-status');
      }
    }

    const granted = new Set<string>();
    try {
      const response = await httpClient.post<PersonalGrantsResponse>(
        '/permissions/query/personal/grants',
        {
          contextIdentifier: { type: 'Nip', value: contextNip },
          permissionTypes: KSEF_REQUIRED_PERMISSIONS.map((p) => p.code),
          permissionState: 'Active',
        },
        { idempotent: true, queryParams: { pageSize: 10 } },
      );
      for (const p of response.data?.permissions ?? []) {
        if (p?.permissionScope) granted.add(p.permissionScope);
      }
      for (const p of response.data?.ownerPermissions ?? []) granted.add(p);
    } catch (error) {
      this.rethrowUnlessRefused(error, 'grants-query');
    }
    const unconfirmed = selectRequiredPermissions(KSEF_REQUIRED_PERMISSIONS, capabilitiesOf(connection))
      .filter((p) => !granted.has(p.code))
      .map((p): UncheckedPermission => ({ kind: 'key-permissions', label: p.label }));
    return buildPermissionReport(KSEF_REQUIRED_PERMISSIONS, capabilitiesOf(connection), () => true, unconfirmed);
  }

  /**
   * A refused read (a 4xx other than 429) only makes the permission answer
   * inconclusive. Anything else (5xx, 429, network, timeout) fails the whole
   * test, so an outage is never reported as a missing permission.
   */
  private rethrowUnlessRefused(error: unknown, probe: string): void {
    const refused =
      error instanceof KsefApiException &&
      error.statusCode !== undefined &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      error.statusCode !== 429;
    if (!refused) throw error;
    this.logger.debug(`KSeF ${probe} probe inconclusive: ${error.name} ${error.statusCode}`);
  }

  private toFailure(error: unknown, latencyMs: number): ConnectionTestResult {
    if (error instanceof KsefPermissionDeniedException) {
      // Authenticated, but refused by an authorization decision - never a bad
      // credential. `ip-not-allowed` and friends are not a permission question.
      if (error.reasonCode !== undefined && error.reasonCode !== 'missing-permissions') {
        return { success: false, status: 403, message: error.message, latencyMs };
      }
      return {
        success: false,
        status: 403,
        message:
          'KSeF token authenticated but is not authorized - generate a new token with the ' +
          '"wystawianie faktur" (InvoiceWrite) and "przeglądanie faktur" (InvoiceRead) permissions',
        latencyMs,
      };
    }
    if (
      error instanceof KsefAuthenticationException ||
      error instanceof KsefApiException ||
      error instanceof KsefConfigException ||
      error instanceof KsefSessionCryptoException
    ) {
      const status =
        error instanceof KsefAuthenticationException || error instanceof KsefApiException
          ? error.statusCode
          : undefined;
      return { success: false, status, message: error.message, latencyMs };
    }
    this.logger.debug(`KSeF connection test failed with an unrecognised error: ${String(error)}`);
    return { success: false, message: 'KSeF connection test failed', latencyMs };
  }
}

/**
 * What the KSeF adapters need from a token (#4459). InvoiceWrite opens, sends
 * to and closes an online session; session status and UPO accept it too (or
 * Introspection), so it is the one write permission needed. InvoiceRead backs
 * `POST /invoices/query/metadata`, used by crash recovery and the offline
 * sweep. `label` is KSeF's own `displayName` for the permission.
 */
export const KSEF_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  { code: 'InvoiceWrite', label: 'Wystawianie faktur', access: 'write', capabilities: ['Invoicing'] },
  { code: 'InvoiceRead', label: 'Przeglądanie faktur', access: 'read', capabilities: ['Invoicing'] },
];

/** Subset of KSeF's `TokenStatusResponseRev2` the probe reads. */
interface TokenStatusResponse {
  requestedPermissions?: ({ code?: string; rawCode?: string } | string)[];
}

/** Subset of KSeF's `QueryPersonalPermissionsResponse` the probe reads. */
interface PersonalGrantsResponse {
  permissions?: { permissionScope?: string }[];
  ownerPermissions?: string[] | null;
}
