/**
 * Erli Connection Tester
 *
 * Probes a live Erli connection with one cheap authenticated GET so OL Admin
 * can show the connection Active (or a clear failure) right after the operator
 * pastes their API key. Builds a no-retry per-connection client via
 * `ErliAdapterFactory` and maps the outcome to the neutral
 * `ConnectionTestResult`. Registered against `ConnectionTesterRegistryService`
 * at `erli.shopapi.v1`.
 *
 * The probe path ({@link ERLI_CONNECTION_PROBE_PATH}) is `GET /me`, confirmed
 * against the live Erli Shop API during the #992 sandbox spike. The tester's
 * auth/result logic is endpoint-agnostic and the unit tests mock `fetch`, so
 * `ERLI_CONNECTION_PROBE_PATH` is the single line to change should the probe
 * endpoint ever move.
 *
 * Permissions (#4459): since 2026-10-12 Erli API keys carry scopes, and
 * `GET /me` returns the calling key's `scopes`. The tester compares them with
 * {@link ERLI_REQUIRED_PERMISSIONS} for the enabled capabilities, so one click
 * names every missing scope. A response without `scopes` (a key created before
 * that date, or an older API) has full access per the vendor changelog, so
 * nothing is reported missing. One request in total, read-only.
 *
 * @module libs/integrations/erli/src/infrastructure/adapters
 * @see {@link ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type RequiredPermission,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { ErliAdapterFactory } from '../../application/erli-adapter.factory';
import type { IErliAdapterFactory } from '../../application/interfaces/erli-adapter.factory.interface';
import { ErliApiException } from '../../domain/exceptions/erli-api.exception';
import { ErliAuthenticationException } from '../../domain/exceptions/erli-authentication.exception';
import { ErliConfigException } from '../../domain/exceptions/erli-config.exception';
import { ErliMissingScopeException } from '../../domain/exceptions/erli-missing-scope.exception';
import { ErliNetworkException } from '../../domain/exceptions/erli-network.exception';
import { ErliRateLimitException } from '../../domain/exceptions/erli-rate-limit.exception';

/**
 * Probe path — verified against the live Erli Shop API (#992 spike). `GET /me`
 * is the cheap authenticated identity endpoint: it requires auth (a bad key
 * returns 401), takes no parameters, and has no side effects. The previously
 * assumed `/offers?limit=1` does not exist on the real API.
 */
const ERLI_CONNECTION_PROBE_PATH = '/me';

/**
 * The key scopes Erli's adapters need, scoped by the capability whose adapter
 * makes the call. `label` is the scope code as the Erli panel shows it. A
 * write scope includes its `:read` twin. Dictionaries need no scope.
 *
 * - `product`: `ErliOfferManagerAdapter` POST/PATCH/GET `/products`.
 * - `pricelist:read`: `GET /delivery/priceLists` (offers) and
 *   `GET /delivery/priceListsDetails` (order source delivery methods).
 * - `order`: `ErliOrderSourceAdapter` GET `/orders/{id}`, PATCH
 *   `/orders/{id}/status`, `POST /shipping/external`, `GET /inbox`,
 *   `POST /inbox/mark-read`. Erli does not document the scope of `/inbox` and
 *   `/shipping/external`; `order` is assumed.
 * - `hook`: `PUT /hooks/{name}` registers the order webhooks.
 * - `product:read` (optional): the order source reads an offer's dispatch time
 *   for the ship-by estimate and falls back to the connection default without it.
 */
export const ERLI_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  { code: 'product', label: 'product', access: 'write', capabilities: ['OfferManager'] },
  {
    code: 'pricelist:read',
    label: 'pricelist:read',
    access: 'read',
    capabilities: ['OfferManager', 'OrderSource'],
  },
  { code: 'order', label: 'order', access: 'write', capabilities: ['OrderSource'] },
  { code: 'hook', label: 'hook', access: 'write', capabilities: ['OrderSource'] },
  {
    code: 'product:read',
    label: 'product:read',
    access: 'read',
    capabilities: ['OrderSource'],
    optional: true,
  },
];

/** No-retry budget: a connection probe should fail fast, not back off. */
const NO_RETRY = { maxRetries: 0, initialDelayMs: 0, maxDelayMs: 0, backoffMultiplier: 1 } as const;

export class ErliConnectionTesterAdapter implements ConnectionTesterPort {
  // Depends on the IErliAdapterFactory abstraction (defaulting to the concrete
  // factory) so the construction seam is injectable and the infra→application
  // edge is against an interface, not a concrete application class.
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly factory: IErliAdapterFactory = new ErliAdapterFactory()
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other Erli call
      // site, not a bare globalThis.fetch.
      const fetchImpl = this.http.forConnection(connection);
      const client = await this.factory.createHttpClient(
        connection,
        credentialsResolver,
        fetchImpl,
        NO_RETRY,
      );
      const response = await client.get<unknown>(ERLI_CONNECTION_PROBE_PATH);
      const passed: ConnectionTestResult = {
        success: true,
        status: response.status,
        // `GET /me` requires auth, so a 2xx confirms both reachability and a
        // valid credential (endpoint verified against the sandbox, #992).
        message: 'Connection reachable and credentials accepted',
        latencyMs: Date.now() - startedAt,
      };
      const scopes = readScopes(response.data);
      const report = buildPermissionReport(
        ERLI_REQUIRED_PERMISSIONS,
        connection.enabledCapabilities,
        // No `scopes` on /me: a pre-scope key with full access (Erli CHANGELOG).
        (p) => scopes === undefined || isScopeGranted(scopes, p.code),
      );
      return withPermissionReport(passed, report);
    } catch (error) {
      return this.toFailure(error, Date.now() - startedAt);
    }
  }

  private toFailure(error: unknown, latencyMs: number): ConnectionTestResult {
    // Rate-limit carries `retryAfterMs`, not `statusCode`, so surface the 429 it
    // represents — otherwise the operator loses the real cause (PR1057-TECH-02).
    if (error instanceof ErliRateLimitException) {
      return {
        success: false,
        status: 429,
        message: 'Erli rate limit reached while probing the connection',
        latencyMs,
      };
    }
    // A network-exception message wraps the raw undici cause, which can embed the
    // resolved host/path; collapse it to a bounded fixed string so no internal
    // request detail reaches OL Admin (PR1057-SEC-01).
    if (error instanceof ErliNetworkException) {
      return {
        success: false,
        status: undefined,
        outcome: 'unreachable',
        message: 'Erli connection failed (network error)',
        latencyMs,
      };
    }
    // Auth / API / config messages are bounded and never carry the bearer key,
    // so they reach the operator-facing result verbatim. Anything else (e.g. a
    // raw fetch/undici error) collapses to a fixed string.
    if (
      error instanceof ErliAuthenticationException ||
      error instanceof ErliApiException ||
      error instanceof ErliConfigException ||
      error instanceof ErliMissingScopeException
    ) {
      const status =
        'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : undefined;
      return { success: false, status, message: error.message, latencyMs };
    }
    return { success: false, status: undefined, message: 'Erli probe failed', latencyMs };
  }
}

/** The key's `scopes` from a `GET /me` body, or undefined when it reports none. */
function readScopes(body: unknown): readonly string[] | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const scopes = (body as { scopes?: unknown }).scopes;
  if (!Array.isArray(scopes)) return undefined;
  return scopes.filter((s): s is string => typeof s === 'string');
}

/** A write scope (`product`) includes its read twin (`product:read`). */
function isScopeGranted(scopes: readonly string[], code: string): boolean {
  const READ_SUFFIX = ':read';
  return (
    scopes.includes(code) ||
    (code.endsWith(READ_SUFFIX) && scopes.includes(code.slice(0, -READ_SUFFIX.length)))
  );
}
