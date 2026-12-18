/**
 * eparagony.pl Connection Tester
 *
 * Probes a live connection so OL Admin can show it Active (or a clear failure)
 * right after the operator saves their client credentials.
 *
 * The probe is the OAuth token request itself, not an API read. That is the
 * right choice here rather than a convenience: the token endpoint is the only
 * call that exercises the client id, the client secret AND the granted scope
 * set in one round-trip, and a scope OL is not granted fails at token issuance
 * rather than at the endpoint it would have unlocked.
 *
 * When the connection names its fiscal device, the tester ALSO reports the
 * device's liveness - but only ever as extra text on a successful result, never
 * as a failure. Two reasons, and the second is the important one:
 *
 *   - The device is the seller's, sitting behind the vendor's own print service.
 *     A quiet printer is an operations problem for the seller, not a broken
 *     OpenLinker connection, and reporting it as a connection failure would send
 *     the operator to re-check credentials that are fine.
 *   - The vendor's sandbox has no device attached at all and answers `INACTIVE`
 *     for every device number. Failing on `INACTIVE` would make every sandbox
 *     connection permanently untestable.
 *
 * ## Permissions (#4459)
 *
 * A refused scope answers `400 invalid_scope` naming only the FIRST refused
 * scope, so the tester drops it and asks again until a token is issued (at most
 * one extra token request per declared scope, sequential: the endpoint is
 * rate-limited per IP). A granted `scope` field missing a requested name (an
 * unknown scope is silently dropped) counts as refused too. A device read
 * answering `403` means `printer_get` is withheld, which is a missing
 * permission, not a quiet device.
 *
 * Sending invoices on to KSeF can only be seen on a real `POST /documents`
 * (`KSEF_DISABLED`), so it is listed as unchecked.
 *
 * @module libs/integrations/eparagony/src/infrastructure/adapters
 * @see {@link ConnectionTesterPort}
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
import type { Connection } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { EparagonyApiError } from '../../domain/exceptions/eparagony-api.error';
import { EparagonyConfigException } from '../../domain/exceptions/eparagony-config.exception';
import { EparagonyNetworkError } from '../../domain/exceptions/eparagony-network.error';
import { EparagonyScopeRefusedError } from '../../domain/exceptions/eparagony-scope-refused.error';
import { readEparagonyConnectionConfig } from '../../domain/policies/connection-config.policy';
import { resolveEparagonyHosts } from '../../domain/policies/eparagony-hosts.policy';
import type { EparagonyPrinterStatusResponse } from '../../domain/types/eparagony-api.types';
import type { EparagonyCredentials } from '../../domain/types/eparagony-credentials.types';
import { EPARAGONY_PRINTER_SCOPE, EPARAGONY_SCOPES } from '../../eparagony.constants';
import { EparagonyHttpClient } from '../http/eparagony-http-client';

const DEVICE_ACTIVE = 'ACTIVE';

/**
 * The OAuth scopes the adapters' requests need, by capability. `printer_get`
 * applies only when the connection names a fiscal device. Label is the scope
 * code: the vendor's panel shows nothing else.
 */
export const EPARAGONY_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  // POST /documents, both lanes.
  {
    code: 'document_create',
    label: 'document_create',
    access: 'write',
    capabilities: ['Fiscalization', 'Invoicing'],
  },
  // GET documents/{token}/status, both lanes.
  {
    code: 'ecommerce',
    label: 'ecommerce',
    access: 'read',
    capabilities: ['Fiscalization', 'Invoicing'],
  },
  // GET printers/{nr}/status, the device read below.
  {
    code: EPARAGONY_PRINTER_SCOPE,
    label: EPARAGONY_PRINTER_SCOPE,
    access: 'read',
    capabilities: ['Fiscalization'],
  },
];

const KSEF_LANE: UncheckedPermission = { kind: 'document-lane', label: 'KSeF' };

export class EparagonyConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(EparagonyConnectionTesterAdapter.name);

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

      const credentials = await credentialsResolver.get<EparagonyCredentials>(
        connection.credentialsRef,
      );
      const config = readEparagonyConnectionConfig(connection.config);
      const hosts = resolveEparagonyHosts(config, connection.id);

      const client = new EparagonyHttpClient(
        {
          connectionId: connection.id,
          apiBaseUrl: hosts.apiBaseUrl,
          authBaseUrl: hosts.authBaseUrl,
          clientId: credentials.clientId,
          clientSecret: credentials.clientSecret,
          ...(credentials.integrationId === undefined
            ? {}
            : { integrationId: credentials.integrationId }),
        },
        this.logger,
        // Connection-bound outbound transport (#1810) - an operator can click
        // "Test connection" repeatedly, and the vendor rate-limits its token
        // endpoint per IP.
        this.http.forConnection(connection),
      );

      const device = config.fiscalDeviceUniqueNumber?.trim() || undefined;
      const required = EPARAGONY_REQUIRED_PERMISSIONS.filter(
        (p) => p.code !== EPARAGONY_PRINTER_SCOPE || device !== undefined,
      );
      const applicable = selectRequiredPermissions(required, connection.enabledCapabilities);
      // A connection needing none of them still proves its credentials on the runtime set.
      const requested =
        applicable.length > 0 ? applicable.map((p) => p.code) : [...EPARAGONY_SCOPES];
      const granted = await this.grantedScopes(client, requested);

      let deviceNote = '';
      if (device !== undefined && granted.has(EPARAGONY_PRINTER_SCOPE)) {
        const note = await this.describeDevice(client, device);
        if (note === null) granted.delete(EPARAGONY_PRINTER_SCOPE);
        else deviceNote = note;
      }

      const caps = connection.enabledCapabilities;
      const invoicing = caps === undefined || caps.length === 0 || caps.includes('Invoicing');
      const report = buildPermissionReport(
        required,
        caps,
        (p) => granted.has(p.code),
        invoicing ? [KSEF_LANE] : [],
      );

      return withPermissionReport(
        {
          success: true,
          status: 200,
          message: `Credentials accepted and the requested scopes were granted.${deviceNote}`,
          latencyMs: Date.now() - startedAt,
        },
        report,
      );
    } catch (error) {
      return this.toFailure(error, Date.now() - startedAt);
    }
  }

  /**
   * The requested scopes the vendor grants. Each `invalid_scope` answer names
   * one refused scope; it is dropped and the rest asked for again, so the loop
   * runs at most once per requested scope. Any other failure propagates as the
   * credential failure it is.
   */
  private async grantedScopes(
    client: EparagonyHttpClient,
    requested: readonly string[],
  ): Promise<Set<string>> {
    let remaining = [...requested];
    while (remaining.length > 0) {
      try {
        const reported = await client.probeScopes(remaining);
        return new Set((reported ?? remaining).filter((s) => remaining.includes(s)));
      } catch (error) {
        if (!(error instanceof EparagonyScopeRefusedError) || !remaining.includes(error.scope)) {
          throw error;
        }
        const refused = error.scope;
        remaining = remaining.filter((s) => s !== refused);
      }
    }
    return new Set();
  }

  /**
   * Best-effort device liveness note for the success message, or `null` when
   * the vendor answers `403` (the token lacks `printer_get`). Never throws and
   * never turns a good credential check into a failure otherwise.
   */
  private async describeDevice(client: EparagonyHttpClient, device: string): Promise<string | null> {
    try {
      const { data } = await client.get<EparagonyPrinterStatusResponse>(
        `printers/${encodeURIComponent(device)}/status`,
      );
      const status = typeof data?.status === 'string' ? data.status.trim().toUpperCase() : null;
      if (status === DEVICE_ACTIVE) {
        return ` Fiscal device ${device} was seen active recently.`;
      }
      return (
        ` Fiscal device ${device} reports "${status ?? 'unknown'}" - it may be offline, or this may be ` +
        `a sandbox with no device attached. This does not affect the connection itself.`
      );
    } catch (error) {
      if (error instanceof EparagonyApiError && error.statusCode === 403) {
        return null;
      }
      this.logger.warn(
        `eparagony.pl device status probe failed for ${device}: ${describe(error)}`,
      );
      return ` The fiscal device status could not be read; this does not affect the connection itself.`;
    }
  }

  private toFailure(error: unknown, latencyMs: number): ConnectionTestResult {
    if (error instanceof EparagonyApiError) {
      // `message` is bounded and secret-free by construction; `responseBody` is a
      // separate field that may restate submitted data and never reaches here.
      return { success: false, status: error.statusCode, message: error.message, latencyMs };
    }
    if (error instanceof EparagonyConfigException) {
      return { success: false, message: error.reason, latencyMs };
    }
    if (error instanceof EparagonyNetworkError) {
      return { success: false, message: error.message, latencyMs };
    }
    // Anything else (credential resolution, an unexpected runtime failure)
    // collapses to a fixed string so no internal detail leaks to the operator.
    return { success: false, message: 'eparagony.pl probe failed', latencyMs };
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
