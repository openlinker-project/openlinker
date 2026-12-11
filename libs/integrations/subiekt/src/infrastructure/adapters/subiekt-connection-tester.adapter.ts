/**
 * Subiekt Connection Tester Adapter (#753)
 *
 * Implements `ConnectionTesterPort`. Reads `bridgeBaseUrl`, builds the HTTP
 * client INSIDE a catch-all (so a construction `SubiektConfigException` becomes
 * a failed `ConnectionTestResult`, never a throw), and probes an AUTHORIZED
 * bridge route.
 *
 * What a pass means: the bridge is reachable AND it accepted our credentials.
 * It used to mean reachable ALONE, because the probe was `GET /health`, which
 * both bridges exempt from their auth middleware — so a connection with no
 * token passed the test and then failed 401 on its first invoice. The same
 * seam backs the `subiekt.bridge.reachabilitySweep` job, which was therefore
 * blind to a rotated bridge token, the likeliest way a working connection stops
 * working.
 *
 * Credentials guard: resolve the bridge token ONLY when
 * `connection.credentialsRef` is truthy; otherwise probe with no token — which
 * is now a probe that FAILS against any bridge with auth configured, and that
 * is the point. Never call `credentialsResolver.get('')`. NEVER throws — all
 * failures become a structured `ConnectionTestResult { success:false }`. The
 * token is never logged or echoed; the client redacts it from any bridge-
 * supplied reason before it reaches the message.
 *
 * Permissions (#4459): once the credentials work, the tester reads `/health`
 * for a Sfera session verdict and, when `stockMagazynId` is configured,
 * checks it against `/api/warehouses`. Both are reads. The GT bridge does not
 * report its Sfera session yet (a licence or operator problem shows only on
 * the first write), so the operator's Sfera rights stay `unchecked`.
 *
 * @module libs/integrations/subiekt/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  selectRequiredPermissions,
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
import { SubiektRejectedError } from '../../bridge/subiekt-bridge.errors';
import type { SubiektConnectionConfig } from '../../domain/types/subiekt-connection-config.types';
import type { SubiektBridgeCredentials } from '../../domain/types/subiekt-credentials.types';

/**
 * What the GT bridge's adapters need beyond a working token. Every capability
 * whose adapter writes through Sfera (invoices, ZK orders, products, stock
 * adjustments, fiscal receipts) needs a live Sfera session: a valid licence
 * and an operator who can log in. OrderSource reads SQL only.
 */
export const SUBIEKT_GT_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  {
    code: 'sfera-session',
    label: 'Sesja Sfery (licencja lub logowanie operatora)',
    access: 'write',
    capabilities: [
      'Invoicing',
      'ProductMaster',
      'InventoryMaster',
      'OrderProcessorManager',
      'Fiscalization',
    ],
  },
];

const SFERA_OPERATOR_UNCHECKED: UncheckedPermission = {
  kind: 'operator-rights',
  label: 'Licencja Sfery i operator',
};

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

      // Probe an AUTHORIZED route, not /health. Both bridges exempt /health
      // from auth, so the previous probe answered "OK" for a connection with no
      // token whose every invoice would then 401 — a green tick on a broken
      // setup. See `checkReachableAndAuthorized`.
      await client.checkReachableAndAuthorized();

      const magazynId = config.stockMagazynId;
      const [health, warehouses] = await Promise.all([
        readOrUnknown(() => client.readHealth()),
        typeof magazynId === 'number'
          ? readOrUnknown(() => client.listWarehouses())
          : Promise.resolve(undefined),
      ]);

      if (
        typeof magazynId === 'number' &&
        warehouses !== undefined &&
        !warehouses.warehouses.some((w) => w.id === magazynId)
      ) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: `Configured stockMagazynId ${magazynId} is not a Subiekt warehouse (known: ${
            warehouses.warehouses.map((w) => w.id).join(', ') || 'none'
          })`,
          latencyMs: Date.now() - startedAt,
        };
      }

      const caps = connection.enabledCapabilities;
      const sferaNeeded =
        selectRequiredPermissions(SUBIEKT_GT_REQUIRED_PERMISSIONS, caps).length > 0;
      const report = buildPermissionReport(
        SUBIEKT_GT_REQUIRED_PERMISSIONS,
        caps,
        // Absent means the bridge does not report it: not a refusal.
        () => health?.sferaSession !== 'invalid',
        sferaNeeded ? [SFERA_OPERATOR_UNCHECKED] : [],
      );

      return withPermissionReport(
        { success: true, message: 'OK', latencyMs: Date.now() - startedAt },
        report,
      );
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

/**
 * A read whose business rejection means "the bridge cannot tell" (an older
 * bridge answers 404 for a route it lacks). Transport faults still throw and
 * fail the test, so a timeout is never read as a missing permission.
 */
async function readOrUnknown<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error: unknown) {
    if (error instanceof SubiektRejectedError) return undefined;
    throw error;
  }
}
