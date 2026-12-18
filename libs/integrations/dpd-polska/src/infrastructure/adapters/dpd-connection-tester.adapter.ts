/**
 * DPD Polska Connection Tester Adapter
 *
 * Implements ConnectionTesterPort for DPD connections. DPDServices exposes no
 * cheap `GET /me`-style endpoint — every route is a `POST`. The probe therefore
 * sends an intentionally-empty body to `generatePackagesNumbers`: DPD validates
 * the request BEFORE creating anything, so a valid-credentials call is rejected
 * at validation (HTTP 400, `generationPolicy must not be null`) without minting
 * a waybill or a COD charge, while invalid credentials fail earlier with 401.
 * The 400-vs-401 split is the auth signal. A 401 with no `X-DPD-FID` header
 * sent (no `masterFid` configured) is reported as the missing master FID, not
 * as a bad login: DPD rejects any call without that header (#4459).
 *
 * Once the credentials work, a second read-only probe searches pickup points
 * (`findPoints`, a search that creates nothing): 403 there means the account
 * has no `appservices` access, which the pickup-point finder needs (#4459).
 * The payer FID and the services in the DPD contract show only on a real
 * create, so they are reported as unchecked.
 *
 * A raw `fetch` is used rather than `DpdHttpClient` on purpose: the client maps
 * a 400 to `ShippingProviderRejectionException` (which here means "auth OK"), so
 * reusing it would invert the success semantics.
 *
 * Never throws — all failures are translated into a structured, UI-safe
 * `ConnectionTestResult` with `success: false`.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestOutcome,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type RequiredPermission,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import type { DpdConnectionConfig } from '../../domain/types/dpd-config.types';
import { DpdEnvironmentValues } from '../../domain/types/dpd-config.types';
import type { DpdCredentials } from '../../domain/types/dpd-credentials.types';
import { getDpdServicesBaseUrl } from '../http/dpd-hosts';

const PROBE_PATH = '/public/shipment/v1/generatePackagesNumbers';
/** Same route `DpdShippingAdapter.findPickupPoints` calls. */
const POINT_SEARCH_PATH = '/public/appservices/v1/findPoints';
const PROBE_TIMEOUT_MS = 10_000;

/**
 * What the DPD adapters need beyond working credentials. Pickup-point search
 * (`PickupPointFinder`) is a sub-capability of `ShippingProviderManager`.
 */
export const DPD_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  {
    code: 'appservices',
    label: 'Punkty odbioru (appservices)',
    access: 'read',
    capabilities: ['ShippingProviderManager'],
  },
];

/** DPD checks these only when a parcel is created. */
const DPD_UNCHECKED_PERMISSIONS: readonly UncheckedPermission[] = [
  { kind: 'payer-id', label: 'FID' },
  { kind: 'contract-services' },
];

export class DpdConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(private readonly http: HttpTransportFactoryPort) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const config = (connection.config ?? {}) as Partial<DpdConnectionConfig>;
      const environment = config.environment;
      if (
        typeof environment !== 'string' ||
        !DpdEnvironmentValues.includes(environment)
      ) {
        return this.fail('Connection is missing a valid DPD environment', startedAt, undefined, 'misconfigured');
      }

      if (!connection.credentialsRef) {
        return this.fail('Connection has no stored credentials', startedAt, undefined, 'misconfigured');
      }
      const credentials = await credentialsResolver.get<DpdCredentials>(connection.credentialsRef);
      if (!credentials?.login || !credentials?.password) {
        return this.fail('Stored credentials are missing login/password', startedAt, undefined, 'misconfigured');
      }

      const masterFid = config.masterFid || undefined;
      const status = await this.probe(connection, environment, credentials, masterFid, PROBE_PATH);
      const auth = this.interpret(status, startedAt, masterFid !== undefined);
      if (!auth.success) return auth;

      const pointsStatus = await this.probe(connection, environment, credentials, masterFid, POINT_SEARCH_PATH);
      // 403 is the only "not permitted" answer; anything else unexpected fails the test.
      if (pointsStatus !== 403 && pointsStatus !== 400 && (pointsStatus < 200 || pointsStatus >= 300)) {
        return this.fail(`Unexpected DPD findPoints status ${pointsStatus}`, startedAt, pointsStatus);
      }
      const report = buildPermissionReport(
        DPD_REQUIRED_PERMISSIONS,
        connection.enabledCapabilities,
        () => pointsStatus !== 403,
        DPD_UNCHECKED_PERMISSIONS,
      );
      return withPermissionReport({ ...auth, latencyMs: Date.now() - startedAt }, report);
    } catch (error) {
      return this.fail((error as Error).message ?? 'DPD probe failed', startedAt);
    }
  }

  /**
   * Issue an empty-body POST and return the HTTP status code. Only ever called
   * with a path where an empty body cannot create or change anything.
   */
  private async probe(
    connection: Connection,
    environment: DpdConnectionConfig['environment'],
    credentials: DpdCredentials,
    masterFid: string | undefined,
    path: string,
  ): Promise<number> {
    const url = new URL(path, getDpdServicesBaseUrl(environment)).toString();
    const token = Buffer.from(`${credentials.login}:${credentials.password}`, 'utf8').toString(
      'base64',
    );
    const headers: Record<string, string> = {
      Authorization: `Basic ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (masterFid) {
      headers['X-DPD-FID'] = masterFid;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      // Connection-bound outbound transport (#1810) — a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other DPD call site,
      // not a bare globalThis.fetch.
      const fetchImpl = this.http.forConnection(connection);
      const response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: '{}',
        signal: controller.signal,
      });
      return response.status;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * A 400 means auth was accepted and only the (deliberately empty) body was
   * rejected — the connection is live. 401/403 are credential failures.
   */
  private interpret(status: number, startedAt: number, sentFid: boolean): ConnectionTestResult {
    if (status === 400) {
      return { success: true, status, message: 'OK', latencyMs: Date.now() - startedAt };
    }
    if (status === 401 && !sentFid) {
      return this.fail(
        '401 Unauthorized without the X-DPD-FID header: the master FID (masterFid) is missing, DPD rejects every call without it',
        startedAt,
        status,
        'misconfigured',
      );
    }
    if (status === 401) {
      return this.fail('401 Unauthorized — check DPD login/password and payer FID', startedAt, status);
    }
    if (status === 403) {
      return this.fail('403 Forbidden — credentials lack access', startedAt, status);
    }
    return this.fail(`Unexpected DPD probe status ${status}`, startedAt, status);
  }

  private fail(
    message: string,
    startedAt: number,
    status?: number,
    outcome?: ConnectionTestOutcome
  ): ConnectionTestResult {
    return { success: false, status, message, latencyMs: Date.now() - startedAt, outcome };
  }
}
