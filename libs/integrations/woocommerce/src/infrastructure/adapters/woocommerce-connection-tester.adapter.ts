/**
 * WooCommerce Connection Tester Adapter
 *
 * Implements `ConnectionTesterPort` for WooCommerce connections. Probes
 * `GET /wp-json/wc/v3/products?per_page=1` with the stored credentials, then
 * (#4459) one `GET ?per_page=1` per endpoint group the enabled capabilities
 * use (`WOOCOMMERCE_REQUIRED_PERMISSIONS`), in parallel, and names every group
 * WooCommerce refuses. Read-only: the key's Read/Write level is invisible to a
 * GET, so it is reported as unchecked rather than probed with a write.
 *
 * Probe choice rationale:
 * - Requires `products:read` scope — the same key permission needed by the
 *   ProductMaster capability (#874), so a passing test guarantees the key
 *   is scoped correctly for the next capability.
 * - Avoids `system_status` which requires a broader `read_shop` scope and
 *   would produce false negatives for minimal API keys.
 *
 * Never throws — all failures are translated into a structured
 * `ConnectionTestResult` with `success: false`. Unexpected failures (network
 * errors, timeouts) are logged at warn level so they appear in server logs
 * even if the operator doesn't inspect the API response.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters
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
import type { Connection, ConnectionRateLimit } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { WooCommerceHttpClient } from '../http/woocommerce-http-client';
import { WooCommerceUnauthorizedException } from '../../domain/exceptions/woocommerce-unauthorized.exception';
import { WooCommerceNetworkException } from '../../domain/exceptions/woocommerce-network.exception';
import { WooCommerceHttpResponseException } from '../http/woocommerce-http-response.exception';
import { WooCommerceMissingPermissionException } from '../../domain/exceptions/woocommerce-missing-permission.exception';
import {
  WOOCOMMERCE_REQUIRED_PERMISSIONS,
  WOOCOMMERCE_WRITING_CAPABILITIES,
} from '../../domain/types/woocommerce-required-permissions.types';
import type { WooCommerceConnectionConfig } from '../../domain/types/woocommerce-config.types';
import type { WooCommerceCredentials } from '../../domain/types/woocommerce-credentials.types';

export class WooCommerceConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(WooCommerceConnectionTesterAdapter.name);

  constructor(
    private readonly http: HttpTransportFactoryPort,
    // The plugin manifest's `defaultRateLimit` (#1810) — passed in by the
    // registration call site (`woocommerce-plugin.ts`) rather than imported
    // back from it, which would create a module-load cycle
    // (woocommerce-plugin.ts -> this file -> woocommerce-plugin.ts).
    private readonly defaultRateLimit?: ConnectionRateLimit,
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const config = (connection.config ?? {}) as Partial<WooCommerceConnectionConfig>;
      if (typeof config.siteUrl !== 'string' || config.siteUrl.length === 0) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Connection config is missing siteUrl',
          latencyMs: Date.now() - startedAt,
        };
      }

      const credentials = await credentialsResolver.get<WooCommerceCredentials>(
        connection.credentialsRef,
      );

      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other WooCommerce
      // call site, not a bare globalThis.fetch.
      const fetchImpl = this.http.forConnection(connection, this.defaultRateLimit);

      const client = new WooCommerceHttpClient(
        config.siteUrl,
        credentials.consumerKey,
        credentials.consumerSecret,
        fetchImpl,
        // maxRetries: 0 — connection test is a single-shot probe; retries would
        // mask real latency and make auth failures harder to diagnose.
        { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1, maxDelayMs: 0 },
      );

      // Proves the credentials. A permission refusal here still proves them:
      // WooCommerce only answers that way to a key it accepted.
      const refused = new Set<string>();
      if (!(await this.isGranted(client, 'products'))) refused.add('products');

      // Bounded: at most one probe per declared group (10), through the
      // connection's rate limiter. Any non-permission failure rejects the
      // whole test with the existing outcome below.
      const enabled = connection.enabledCapabilities;
      const probes = selectRequiredPermissions(WOOCOMMERCE_REQUIRED_PERMISSIONS, enabled).filter(
        (p) => p.code !== 'products',
      );
      const answers = await Promise.all(probes.map((p) => this.isGranted(client, p.code)));
      probes.forEach((p, i) => {
        if (!answers[i]) refused.add(p.code);
      });

      const writes =
        enabled === undefined ||
        enabled.length === 0 ||
        enabled.some((c) => WOOCOMMERCE_WRITING_CAPABILITIES.includes(c));
      const unchecked: UncheckedPermission[] = writes
        ? [{ kind: 'write-access', label: 'Odczyt/Zapis' }]
        : [];

      return withPermissionReport(
        { success: true, message: 'OK', latencyMs: Date.now() - startedAt },
        buildPermissionReport(
          WOOCOMMERCE_REQUIRED_PERMISSIONS,
          enabled,
          (p) => !refused.has(p.code),
          unchecked,
        ),
      );
    } catch (error) {
      if (error instanceof WooCommerceUnauthorizedException) {
        // WooCommerceUnauthorizedException covers both 401 and 403.
        // Check the error message to surface the correct HTTP status in the result.
        const statusInMsg = error.message.includes('403') ? 403 : 401;
        return {
          success: false,
          status: statusInMsg,
          message: 'WooCommerce authentication failed — check consumer key and secret',
          latencyMs: Date.now() - startedAt,
        };
      }

      if (error instanceof WooCommerceHttpResponseException) {
        const status = error.statusCode;
        if (status === 404) {
          return {
            success: false,
            status,
            message:
              'WooCommerce REST API not found — verify the site URL and that WooCommerce is installed',
            latencyMs: Date.now() - startedAt,
          };
        }
        if (status >= 500) {
          this.logger.warn('WooCommerce connection test failed', {
            connectionId: connection.id,
            status,
            error: error.message,
          });
          return {
            success: false,
            status,
            message: `WooCommerce returned an unexpected error (HTTP ${status})`,
            latencyMs: Date.now() - startedAt,
          };
        }
        this.logger.warn('WooCommerce connection test failed', {
          connectionId: connection.id,
          status,
          error: error.message,
        });
        return {
          success: false,
          status,
          message: `WooCommerce returned HTTP ${status}`,
          latencyMs: Date.now() - startedAt,
        };
      }

      if (error instanceof WooCommerceNetworkException) {
        const isTimeout = error.message.includes('timed out');
        if (isTimeout) {
          this.logger.warn('WooCommerce connection test timed out', {
            connectionId: connection.id,
          });
          return {
            success: false,
            outcome: 'timeout',
            message:
              'WooCommerce connection test timed out — the site did not respond in time',
            latencyMs: Date.now() - startedAt,
          };
        }
        this.logger.warn('WooCommerce connection test failed', {
          connectionId: connection.id,
          error: error.message,
        });
        return {
          success: false,
          outcome: 'unreachable',
          // Include the original error message so operators see e.g. "ECONNREFUSED"
          message: error.originalError?.message ?? error.message,
          latencyMs: Date.now() - startedAt,
        };
      }

      const err = error as { message?: string };
      this.logger.warn('WooCommerce connection test failed unexpectedly', {
        connectionId: connection.id,
        error: err.message,
      });
      return {
        success: false,
        message: err.message ?? 'WooCommerce connection test failed',
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  /** False only when WooCommerce refuses the group for lack of permission. */
  private async isGranted(client: WooCommerceHttpClient, code: string): Promise<boolean> {
    try {
      await client.get(`/wp-json/wc/v3/${code}?per_page=1`);
      return true;
    } catch (error) {
      if (error instanceof WooCommerceMissingPermissionException) return false;
      throw error;
    }
  }
}
