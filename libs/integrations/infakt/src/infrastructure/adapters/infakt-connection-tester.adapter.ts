/**
 * Infakt Connection Tester
 *
 * Probes a live Infakt connection with one cheap authenticated GET so OL Admin
 * can show the connection Active (or a clear failure) right after the operator
 * pastes their API key. Resolves credentials directly and builds a bare
 * `InfaktHttpClient` (mirrors the `SubiektConnectionTesterAdapter` precedent —
 * Infakt's factory only exposes `createInvoicingAdapter`, not a standalone
 * HTTP-client construction seam) and maps the outcome to the neutral
 * `ConnectionTestResult`. Registered against `ConnectionTesterRegistryService`
 * at `infakt.accounting.v1`.
 *
 * The probe path ({@link INFAKT_CONNECTION_PROBE_PATH}) is `GET /clients.json`
 * with `limit=1` — a real, already-used Infakt v3 endpoint (see
 * `InfaktInvoicingAdapter.findClientByNip`), cheap, side-effect-free, and
 * requires a valid API key so a 2xx confirms both reachability and credential
 * validity, same posture as Erli's `GET /me`.
 *
 * Logs the resolved environment + host before probing (#2179 review round 3,
 * Suggestion #2): sandbox vs production is the difference between a test
 * document and a legally issued invoice, so which host a "Test connection"
 * click actually reached must be answerable from the log. A `baseUrl` that
 * fails the https guard surfaces as a FAILED result naming the fix, never as
 * an unhandled 500.
 *
 * Permissions (#4459): inFakt API keys carry no scopes and inFakt exposes no
 * endpoint for a key's permissions or the account's KSeF status, so the probe
 * can only prove the key works and may read clients. Everything else goes to
 * `unchecked`: the key's permissions always, and the KSeF lane when Invoicing
 * is enabled, since KSeF sending shows only at the first `send_to_ksef`.
 *
 * @module libs/integrations/infakt/src/infrastructure/adapters
 * @see {@link ConnectionTesterPort}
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
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { INFAKT_RESOURCE_LABELS, InfaktHttpClient } from '../http/infakt-http-client';
import { InfaktApiError } from '../../domain/exceptions/infakt-api.error';
import { InfaktConfigException } from '../../domain/exceptions/infakt-config.exception';
import {
  describeInfaktTarget,
  resolveInfaktBaseUrl,
} from '../../domain/policies/infakt-base-url.policy';
import type { InfaktCredentials, InfaktConnectionConfig } from '../../domain/types/infakt-connection.types';

const INFAKT_CONNECTION_PROBE_PATH = 'clients.json';

/**
 * The only permission a read-only probe can check: the key may read clients
 * (the probe itself). Every other resource needs a write to prove.
 */
export const INFAKT_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  { code: 'clients', label: INFAKT_RESOURCE_LABELS.clients, access: 'read', capabilities: [] },
];

function infaktUnchecked(enabledCapabilities: readonly string[] | undefined): UncheckedPermission[] {
  const invoicing =
    enabledCapabilities === undefined || enabledCapabilities.length === 0 || enabledCapabilities.includes('Invoicing');
  return [
    { kind: 'key-permissions' },
    ...(invoicing ? [{ kind: 'document-lane' as const, label: 'KSeF' }] : []),
  ];
}

export class InfaktConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(InfaktConnectionTesterAdapter.name);

  constructor(private readonly http: HttpTransportFactoryPort) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      if (!connection.credentialsRef) {
        return {
          success: false,
          outcome: 'misconfigured',
          message: 'Connection has no stored credentials',
          latencyMs: Date.now() - startedAt,
        };
      }

      const credentials = await credentialsResolver.get<InfaktCredentials>(connection.credentialsRef);
      const config = (connection.config ?? {}) as InfaktConnectionConfig;
      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other Infakt call
      // site, not a bare globalThis.fetch.
      const fetchImpl = this.http.forConnection(connection);
      const baseUrl = resolveInfaktBaseUrl(config, connection.id);
      this.logger.log(
        `Infakt connection ${connection.id} probe target: ${describeInfaktTarget(config, baseUrl)}`,
      );
      const client = new InfaktHttpClient(
        { apiKey: credentials.apiKey, baseUrl },
        this.logger,
        fetchImpl,
      );

      let status = 200;
      try {
        await client.get(INFAKT_CONNECTION_PROBE_PATH, { limit: '1' });
      } catch (error) {
        // 403: the key reached inFakt but may not read clients. Anything else
        // is not a permission finding and fails the test as before.
        if (!(error instanceof InfaktApiError) || error.statusCode !== 403) throw error;
        status = 403;
      }

      const report = buildPermissionReport(
        INFAKT_REQUIRED_PERMISSIONS,
        connection.enabledCapabilities,
        () => status !== 403,
        infaktUnchecked(connection.enabledCapabilities),
      );
      return withPermissionReport(
        {
          success: true,
          status,
          // GET /clients.json requires auth, so a 2xx confirms both reachability
          // and a valid credential.
          message: 'Connection reachable and credentials accepted',
          latencyMs: Date.now() - startedAt,
        },
        report,
      );
    } catch (error) {
      return this.toFailure(error, Date.now() - startedAt);
    }
  }

  private toFailure(error: unknown, latencyMs: number): ConnectionTestResult {
    // InfaktApiError.message is bounded and bearer-safe; responseBody is a
    // SEPARATE field that may echo back submitted data and must never reach
    // the operator-facing result.
    if (error instanceof InfaktApiError) {
      if (error.statusCode === 401) {
        return { success: false, status: 401, outcome: 'unauthorized', message: error.message, latencyMs };
      }
      if (error.statusCode === 402) {
        // 402 Payment Required: most likely the account's plan has no API access (unverified, no sandbox).
        return {
          success: false,
          status: 402,
          outcome: 'misconfigured',
          message: 'Infakt refused API access (HTTP 402): the inFakt plan may not include API access',
          latencyMs,
        };
      }
      return { success: false, status: error.statusCode, message: error.message, latencyMs };
    }
    // A misconfigured connection is an operator-fixable state, not an internal
    // fault (#2179 review round 3, Important #1): `resolveInfaktBaseUrl` throws
    // this for a non-https legacy `baseUrl` override, and it must read as an
    // actionable failed test rather than collapsing into the opaque catch-all
    // below (or, worse, escaping as a 500). The message is OL-authored and
    // carries no credential.
    if (error instanceof InfaktConfigException) {
      return {
        success: false,
        status: undefined,
        // The exception message is OL-authored and bounded, so it is forwarded
        // verbatim rather than flattened - it names the offending field, which
        // is the whole point of surfacing this separately.
        outcome: 'misconfigured',
        message: `Infakt connection configuration is invalid: ${error.message}`,
        latencyMs,
      };
    }
    // Anything else (raw fetch/undici error, credential-resolution failure)
    // collapses to a fixed string — never let an internal detail leak to the
    // operator-facing result. But a maintainer debugging this needs SOME
    // trail server-side (#2176) — a raw transport error (e.g. a baseUrl
    // override that resolves to a garbage host) previously left zero log
    // lines anywhere. Log the underlying error's message (and its `cause`,
    // when present — undici wraps DNS/connect failures that way) at warn
    // level; never the operator-facing `message` field above.
    const detail = error instanceof Error ? error.message : String(error);
    const rawCause = error instanceof Error ? error.cause : undefined;
    const cause =
      rawCause !== undefined
        ? ` (cause: ${rawCause instanceof Error ? rawCause.message : String(rawCause)})`
        : '';
    this.logger.warn(`Infakt probe failed: ${detail}${cause}`);
    return { success: false, status: undefined, message: 'Infakt probe failed', latencyMs };
  }
}
