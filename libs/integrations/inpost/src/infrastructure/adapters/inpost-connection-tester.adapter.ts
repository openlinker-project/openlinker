/**
 * InPost Connection Tester Adapter (#771, #4459)
 *
 * Implements `ConnectionTesterPort` for InPost connections with two read-only
 * ShipX calls:
 *
 * 1. `GET /v1/organizations/{organizationId}` proves the token: a bad or
 *    missing token answers 401. With a valid token ShipX ignores the path id
 *    and returns the token's OWN organization, so a returned `id` other than
 *    the configured one means the token belongs to another organization.
 *    (The previous probe, `GET /v1/points`, answered 200 with no token at all
 *    and proved nothing.)
 * 2. `GET /v1/organizations/{organizationId}/shipments?per_page=1` checks the
 *    token may read the organization's shipments; a 403 is reported as a
 *    missing permission rather than a bad token.
 *
 * The organization's `services` list is compared with the ShipX service codes
 * the mapper sends; each one absent is a missing permission. Account balance
 * has no GET, so it is reported as unchecked.
 *
 * Never throws - every failure becomes a structured `ConnectionTestResult`.
 * The probe client runs with `maxRetries: 0` so a stale token fails at once.
 *
 * **Scope, by design (#1807):** this never exercises
 * `POST /v1/organizations/:org/shipments`, so it cannot detect a
 * shipment-payload rejection such as an unknown `target_point`. ShipX has no
 * side-effect-free "validate this shipment" endpoint, and a throwaway shipment
 * would be a real (in production, billable) carrier artifact. A green test
 * means "the token, organization and services are good", not "the next label
 * will generate" (see `docs/setup-guide.md` § 5).
 *
 * @module libs/integrations/inpost/src/infrastructure/adapters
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
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { BASE_URLS, extractConfig, resolveApiToken } from '../../application/inpost-adapter.factory';
import { InpostUnauthorizedException } from '../../domain/exceptions/inpost-unauthorized.exception';
import { InpostForbiddenException } from '../../domain/exceptions/inpost-forbidden.exception';
import {
  ShipXServiceValues,
  type ShipXOrganization,
  type ShipXService,
} from '../../domain/types/inpost-shipx.types';
import { InpostHttpClient } from '../http/inpost-http-client';

/** As InPost Manager Paczek names the services. */
const SHIPX_SERVICE_LABELS: Record<ShipXService, string> = {
  inpost_locker_standard: 'Paczkomat',
  inpost_courier_standard: 'Kurier standard',
};

const SHIPMENTS_PERMISSION_CODE = 'shipments';

/**
 * What an InPost connection needs: read access to the organization's shipments
 * (label, tracking and cancel calls all live under it) and every service code
 * `inpost-shipx.mapper.ts` sends.
 */
export const INPOST_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  {
    code: SHIPMENTS_PERMISSION_CODE,
    label: 'Przesyłki',
    access: 'read',
    capabilities: ['ShippingProviderManager'],
  },
  ...ShipXServiceValues.map(
    (service): RequiredPermission => ({
      code: service,
      label: SHIPX_SERVICE_LABELS[service],
      access: 'write',
      capabilities: ['ShippingProviderManager'],
    }),
  ),
];

export class InpostConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(private readonly http: HttpTransportFactoryPort) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const config = extractConfig(connection);
      const apiToken = await resolveApiToken(connection, credentialsResolver);

      // Connection-bound outbound transport (#1810) - a "Test connection"
      // click is operator-triggered and can be repeated in quick succession;
      // it must go through the same rate limiter as every other InPost call
      // site, not a bare globalThis.fetch. No manifest `defaultRateLimit`
      // argument: InPost ships none (see `inpostAdapterManifest`), and reading
      // it here would import the plugin module the plugin already imports this
      // adapter from - a cycle PrestaShop avoids by injecting the value.
      const fetchImpl = this.http.forConnection(connection);

      const client = new InpostHttpClient(BASE_URLS[config.environment], apiToken, fetchImpl, {
        maxRetries: 0,
        initialDelayMs: 0,
        backoffMultiplier: 1,
        maxDelayMs: 0,
      });
      const orgPath = `/v1/organizations/${encodeURIComponent(config.organizationId)}`;

      const organization = await client.request<ShipXOrganization | undefined>({
        method: 'GET',
        path: orgPath,
      });
      if (organization?.id === undefined) {
        throw new Error('ShipX organization response carries no id');
      }
      if (String(organization.id) !== config.organizationId) {
        return {
          success: false,
          status: 200,
          outcome: 'misconfigured',
          message: `The API token belongs to organization ${String(organization.id)}, not the configured organization ${config.organizationId}`,
          latencyMs: Date.now() - startedAt,
        };
      }

      const shipmentsReadable = await probeShipments(client, `${orgPath}/shipments`);
      const services = organization.services;
      const unchecked: UncheckedPermission[] = [{ kind: 'account-balance' }];
      // No `services` field: skip the comparison rather than guess.
      if (!Array.isArray(services)) unchecked.push({ kind: 'contract-services' });

      const report = buildPermissionReport(
        INPOST_REQUIRED_PERMISSIONS,
        connection.enabledCapabilities,
        (p) =>
          p.code === SHIPMENTS_PERMISSION_CODE
            ? shipmentsReadable
            : !Array.isArray(services) || services.includes(p.code),
        unchecked,
      );

      return withPermissionReport(
        { success: true, status: 200, message: 'OK', latencyMs: Date.now() - startedAt },
        report,
      );
    } catch (error) {
      return {
        success: false,
        status: resolveStatus(error),
        message: error instanceof Error ? error.message : 'InPost probe failed',
        latencyMs: Date.now() - startedAt,
      };
    }
  }
}

/** True when the shipments list is readable; false on a 403; anything else fails the test. */
async function probeShipments(client: InpostHttpClient, path: string): Promise<boolean> {
  try {
    await client.request<unknown>({ method: 'GET', path, query: { per_page: 1 } });
    return true;
  } catch (error) {
    if (error instanceof InpostForbiddenException) return false;
    throw error;
  }
}

/**
 * Best-effort HTTP status for the failure result. ShipX auth rejections (401 /
 * 403) map to `InpostUnauthorizedException`, surfaced here as `401`. Other
 * exceptions may carry a numeric `status`/`statusCode`; otherwise the status is
 * omitted and the operator reads the message.
 */
function resolveStatus(error: unknown): number | undefined {
  if (error instanceof InpostUnauthorizedException) {
    return 401;
  }
  const err = error as { statusCode?: number; status?: number };
  if (typeof err.statusCode === 'number') return err.statusCode;
  if (typeof err.status === 'number') return err.status;
  return undefined;
}
