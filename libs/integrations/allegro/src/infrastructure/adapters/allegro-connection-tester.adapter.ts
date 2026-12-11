/**
 * Allegro Connection Tester Adapter
 *
 * Implements ConnectionTesterPort for Allegro connections. Performs a cheap
 * authenticated probe against `GET /me` (standard OAuth authorization check)
 * to validate that the stored access token + API base URL still work.
 *
 * Once `/me` proves the token, compares the token's own `scope` claim with
 * what the enabled capabilities need (#4459), with no further API call.
 *
 * Never throws — all failures are translated into a structured
 * `ConnectionTestResult` with `success: false`.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters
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
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { AllegroHttpClient } from '../http/allegro-http-client';
import { AllegroConnectionTokenState } from '../http/allegro-connection-token-state';
import { getAllegroRestApiBaseUrl } from '../http/allegro-hosts';
import type { AllegroCredentials } from '../../domain/types/allegro-credentials.types';
import type { AllegroConnectionConfig } from '../../domain/types/allegro-config.types';

/**
 * The OAuth scopes the adapters' requests need, per capability (scope per
 * endpoint from Allegro's public swagger.yaml). Endpoints needing no scope
 * (`/sale/categories`, `/sale/delivery-methods`, `/sale/tax-settings`) are
 * not listed. Labels are the scope codes: the developer app shows no other name.
 */
export const ALLEGRO_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  // GET /me
  {
    code: 'allegro:api:profile:read',
    label: 'allegro:api:profile:read',
    access: 'read',
    capabilities: [],
  },
  // order events, event-stats, checkout-forms, customer-returns
  {
    code: 'allegro:api:orders:read',
    label: 'allegro:api:orders:read',
    access: 'read',
    capabilities: ['OrderSource'],
  },
  // shipments, fulfillment, invoices, billing documents, return rejection
  {
    code: 'allegro:api:orders:write',
    label: 'allegro:api:orders:write',
    access: 'write',
    capabilities: ['OrderSource'],
  },
  // GET /payments/refunds: only refund observation (#4126) stops without it
  {
    code: 'allegro:api:payments:read',
    label: 'allegro:api:payments:read',
    access: 'read',
    capabilities: ['OrderSource'],
    optional: true,
  },
  // offers, offer-events, product-offers, products (catalogue)
  {
    code: 'allegro:api:sale:offers:read',
    label: 'allegro:api:sale:offers:read',
    access: 'read',
    capabilities: ['OfferManager'],
  },
  // product-offers create/edit, quantity-change commands, images
  {
    code: 'allegro:api:sale:offers:write',
    label: 'allegro:api:sale:offers:write',
    access: 'write',
    capabilities: ['OfferManager'],
  },
  // delivery-settings, shipping-rates, responsible-producers, return policies, warranties
  {
    code: 'allegro:api:sale:settings:read',
    label: 'allegro:api:sale:settings:read',
    access: 'read',
    capabilities: ['OfferManager', 'OrderSource'],
  },
  // shipment-management: label, shipment read
  {
    code: 'allegro:api:shipments:read',
    label: 'allegro:api:shipments:read',
    access: 'read',
    capabilities: ['ShippingProviderManager'],
  },
  // shipment-management: create and cancel commands
  {
    code: 'allegro:api:shipments:write',
    label: 'allegro:api:shipments:write',
    access: 'write',
    capabilities: ['ShippingProviderManager'],
  },
];

/**
 * The `scope` claim of an Allegro access token (a JWT), or `null` when it
 * cannot be read. Diagnostic only: the signature is NOT verified, because the
 * token was just accepted by `/me` and nothing is authorised on this value.
 */
export function readAllegroTokenScopes(accessToken: string): Set<string> | null {
  try {
    const payload = accessToken.split('.')[1];
    if (payload === undefined) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      scope?: unknown;
    };
    if (Array.isArray(claims.scope)) {
      return new Set(claims.scope.filter((s): s is string => typeof s === 'string'));
    }
    if (typeof claims.scope === 'string') return new Set(claims.scope.split(/\s+/).filter(Boolean));
    return null;
  } catch {
    return null;
  }
}

export class AllegroConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly http: HttpTransportFactoryPort,
    // The plugin manifest's `defaultRateLimit` (#1810) — passed in by the
    // registration call site (`allegro-plugin.ts`) rather than imported back
    // from it, which would create a module-load cycle
    // (allegro-plugin.ts -> this file -> allegro-plugin.ts). Same shape as
    // the PrestaShop reference adopter.
    private readonly defaultRateLimit?: ConnectionRateLimit
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const config = (connection.config ?? {}) as Partial<AllegroConnectionConfig>;
      const environment = config.environment ?? 'sandbox';
      const apiBaseUrl = config.apiBaseUrl ?? getAllegroRestApiBaseUrl(environment);

      const credentials = await credentialsResolver.get<AllegroCredentials>(
        connection.credentialsRef
      );

      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other Allegro call
      // site, not a bare globalThis.fetch. Passing `defaultRateLimit` mirrors
      // the real client's call site (`allegro-plugin.ts`) so this probe shares
      // that connection's bucket rather than resolving an unlimited one.
      const fetchImpl = this.http.forConnection(connection, this.defaultRateLimit);

      // Probe deliberately runs without a token-refresh callback: a stale or
      // invalid token must surface as a clear failure (caller can prompt the
      // operator to reconnect), not silently rotate behind the operator's back.
      const tokenState = new AllegroConnectionTokenState(connection.id, credentials);
      const client = new AllegroHttpClient(connection.id, apiBaseUrl, tokenState, fetchImpl, {
        maxRetries: 0,
        initialDelayMs: 0,
        maxDelayMs: 0,
        backoffMultiplier: 1,
      });

      const response = await client.get('/me');

      const passed: ConnectionTestResult = {
        success: true,
        status: response.status,
        message: 'OK',
        latencyMs: Date.now() - startedAt,
      };

      const granted = readAllegroTokenScopes(credentials.accessToken);
      // An unreadable token is reported as unchecked, never guessed as missing.
      const unchecked: UncheckedPermission[] =
        granted === null ? [{ kind: 'key-permissions' }] : [];
      const report = buildPermissionReport(
        ALLEGRO_REQUIRED_PERMISSIONS,
        connection.enabledCapabilities,
        (p) => granted === null || granted.has(p.code),
        unchecked
      );
      const result = withPermissionReport(passed, report);
      if (result.success) return result;
      return {
        ...result,
        // A refreshed token keeps the scopes it was issued with.
        message: `${result.message}. Grant them on the Allegro developer app, then reconnect the account.`,
      };
    } catch (error) {
      const err = error as { statusCode?: number; status?: number; message?: string };
      return {
        success: false,
        status:
          typeof err.statusCode === 'number'
            ? err.statusCode
            : typeof err.status === 'number'
              ? err.status
              : undefined,
        message: err.message ?? 'Allegro probe failed',
        latencyMs: Date.now() - startedAt,
      };
    }
  }
}
