/**
 * Subiekt Connection Tester Adapter (#753)
 *
 * Implements `ConnectionTesterPort`. Reads `bridgeBaseUrl`, builds the HTTP
 * client INSIDE a catch-all (so a construction `SubiektConfigException` becomes
 * a failed `ConnectionTestResult`, never a throw), and probes an AUTHORIZED
 * bridge route.
 *
 * What a pass means: the bridge is reachable, it accepted our credentials, and
 * (#4459) its `/health` report shows a logged-in Sfera session and a reachable
 * Subiekt database. It used to mean reachable ALONE, because the probe was `GET /health`, which
 * the bridge exempts from its auth middleware — so a connection with no token
 * passed the test and then failed 401 on its first invoice.
 *
 * Credentials guard: resolve the bridge token ONLY when
 * `connection.credentialsRef` is truthy; otherwise probe with no token — which
 * is now a probe that FAILS against a bridge with `Auth.Enabled`, and that is
 * the point. Never call `credentialsResolver.get('')`. NEVER throws — all
 * failures become a structured `ConnectionTestResult { success:false }`. The
 * token is never logged or echoed; the client redacts it from any bridge-
 * supplied reason before it reaches the message.
 *
 * @module libs/integrations/subiekt-nexo/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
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
import type { Connection, ConnectionRateLimit } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { SubiektBridgeHttpClient } from '../http/subiekt-bridge-http.client';
import type { SubiektConnectionConfig } from '../../domain/types/subiekt-connection-config.types';
import type { SubiektBridgeCredentials } from '../../domain/types/subiekt-credentials.types';

/**
 * What a working Subiekt nexo connection needs beyond an accepted bridge token
 * (#4459). Only the Sfera session is readable: the bridge reports it on
 * `/health`. Issuing every document goes through that session, so an expired
 * Sfera licence or a failed operator login breaks invoicing while the token
 * check still passes.
 */
export const SUBIEKT_NEXO_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  {
    code: 'sfera-session',
    label: 'Sesja Sfery (licencja lub logowanie operatora)',
    access: 'write',
    capabilities: ['Invoicing'],
  },
];

// The operator's rights per document type are not exposed by the bridge.
// Branch and warehouse are fixed by the session itself, so they are no gap.
const UNCHECKED: readonly UncheckedPermission[] = [{ kind: 'operator-rights' }];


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

export class SubiektConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(SubiektConnectionTesterAdapter.name);

  // The manifest's `defaultRateLimit` (#1810) — passed in by the plugin at
  // registration, never re-imported from `subiekt-plugin.ts` here (that
  // module already value-imports this class, and importing it back would
  // reintroduce the cycle PrestaShop's identical constructor shape avoids).
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly defaultRateLimit?: ConnectionRateLimit,
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const config = (connection.config ?? {}) as Partial<SubiektConnectionConfig>;
      if (typeof config.bridgeBaseUrl !== 'string' || config.bridgeBaseUrl.length === 0) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Connection config is missing bridgeBaseUrl',
          latencyMs: Date.now() - startedAt,
        };
      }

      // The bridge token is OPTIONAL — resolve only when credentialsRef is
      // truthy. Never call credentialsResolver.get('').
      let token: string | undefined;
      if (connection.credentialsRef) {
        const credentials = await credentialsResolver.get<SubiektBridgeCredentials>(
          connection.credentialsRef,
        );
        token = credentials.bridgeToken;
      }

      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other Subiekt call
      // site, not a bare globalThis.fetch.
      const fetchImpl = this.http.forConnection(connection, this.defaultRateLimit);

      // Construction may throw SubiektConfigException for a bad / IMDS URL —
      // caught below and translated to a failed result, never a throw.
      const client = new SubiektBridgeHttpClient(config.bridgeBaseUrl, {
        token,
        timeoutMs: config.timeoutMs,
        fetchImpl,
      });

      // Probe an AUTHORIZED route, not /health. The bridge exempts /health from
      // auth, so the previous probe answered "OK" for a connection with no token
      // whose every invoice would then 401 — a green tick on a broken setup.
      // See `checkReachableAndAuthorized`.
      await client.checkReachableAndAuthorized();

      // The token works; now ask the bridge whether Subiekt and the Sfera
      // session behind it do. Sequential on purpose: an auth failure must win.
      const health = await client.readHealth();
      if (health?.subiekt === 'down') {
        return {
          success: false,
          outcome: 'unreachable',
          message: 'The bridge answers, but it cannot reach the Subiekt database',
          latencyMs: Date.now() - startedAt,
        };
      }

      const passed: ConnectionTestResult = {
        success: true,
        message: 'OK',
        latencyMs: Date.now() - startedAt,
      };
      // An older bridge reports no session state: nothing to judge, so the
      // session is not declared as required rather than reported as granted.
      const sessionReported = typeof health?.sferaSession === 'string';
      const report = buildPermissionReport(
        sessionReported ? SUBIEKT_NEXO_REQUIRED_PERMISSIONS : [],
        capabilitiesOf(connection),
        () => health?.sferaSession !== 'invalid',
        UNCHECKED,
      );
      const result = withPermissionReport(passed, report);
      if (result.outcome !== 'missing-permissions') {
        return result;
      }
      return {
        ...result,
        message:
          `${result.message}. The bridge reports the Sfera session as invalid: either the ` +
          'Sfera licence has expired or the operator login (password) failed, or the session ' +
          'was never connected. The bridge does not say which.',
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Subiekt connection test failed';
      this.logger.warn('Subiekt connection test failed', {
        connectionId: connection.id,
        // NOTE: `message` never carries the bridge token (config/transport errors only).
        error: message,
      });
      return {
        success: false,
        message,
        latencyMs: Date.now() - startedAt,
      };
    }
  }
}
