/**
 * Amazon Connection Tester
 *
 * "Test connection" for an Amazon connection. Mints an LWA token and calls
 * `GET /sellers/v1/marketplaceParticipations`, which proves in one request
 * that the credentials work and tells which marketplaces the seller sells in.
 *
 * On `production` the configured marketplaces must all be among the ones the
 * seller participates in; a missing one fails the test and is named, because
 * every later call for it would be refused. On `sandbox` that check is
 * skipped: the static sandbox answers one canned US marketplace whatever is
 * asked (#2881 Evidence #1), so a mismatch there says nothing.
 *
 * Roles (#4459). SP-API has no call listing the roles an app was granted: a
 * missing role shows only as a 403 on an operation that needs it, and Amazon
 * gives about a dozen causes for that same 403 (wrong region, a refresh token
 * minted before the roles changed, the wrong account...). So beside the
 * participations call (Selling Partner Insights) the test sends one cheap GET
 * per role an enabled capability uses, in parallel, and reads a 403 as a
 * missing role only when at least one other probe answered 200. When every
 * probe is refused, nothing tells a missing role from a bad grant, and the
 * test fails as `misconfigured`, as before. The sandbox answers canned data
 * whatever the roles, so it is not probed.
 *
 * Failure messages are bounded strings. A network failure collapses to a fixed
 * sentence (the raw cause can name the host), and nothing echoes a credential.
 *
 * @module libs/integrations/amazon/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  buildPermissionReport,
  selectRequiredPermissions,
  withPermissionReport,
  type ConnectionTestResult,
  type ConnectionTesterPort,
  type CredentialsResolverPort,
  type RequiredPermission,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { CachePort } from '@openlinker/shared';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { AMAZON_MARKETPLACE_PARTICIPATIONS_PATH } from '../../amazon.constants';
import { AmazonAdapterFactory } from '../../application/amazon-adapter.factory';
import type { IAmazonAdapterFactory } from '../../application/interfaces/amazon-adapter.factory.interface';
import { AmazonApiError } from '../../domain/exceptions/amazon-api.error';
import { AmazonAuthenticationError } from '../../domain/exceptions/amazon-authentication.error';
import { AmazonConfigException } from '../../domain/exceptions/amazon-config.exception';
import { AmazonNetworkError } from '../../domain/exceptions/amazon-network.error';
import { resolveCatalogueMarketplaceId } from '../../domain/policies/amazon-config.policy';
import { amazonLatestQueryableMs } from '../../domain/policies/amazon-order-window.policy';
import type { AmazonMarketplaceParticipationsResponse } from '../../domain/types/amazon-api.types';
import type { AmazonConnectionConfig } from '../../domain/types/amazon-config.types';
import { createAmazonPacedFetch } from '../http/amazon-paced-transport';
import type { AmazonSpApiClient } from '../http/amazon-spapi-client';
import type { AmazonSpApiResponse } from '../http/amazon-spapi-client.types';

/**
 * The SP-API roles the adapters need, by the name Seller Central shows. A
 * role covers reads and writes of its APIs alike; `access` says what the
 * capabilities do with it. Amazon Fulfillment is also needed by
 * InventoryMaster when the connection reads FBA stock (`fbaLocationId`).
 */
export const AMAZON_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  // Sellers API: the participations call the test itself makes.
  { code: 'selling-partner-insights', label: 'Selling Partner Insights', access: 'read', capabilities: [] },
  // Orders API (search, get, shipment confirmation) and the returns report.
  {
    code: 'inventory-and-order-tracking',
    label: 'Inventory and Order Tracking',
    access: 'write',
    capabilities: ['OrderSource', 'ReturnSourceReader'],
  },
  // Listings Items, Catalog Items and Product Type Definitions.
  {
    code: 'product-listing',
    label: 'Product Listing',
    access: 'write',
    capabilities: ['OfferManager', 'OfferCreator', 'CategoryBrowser', 'EanCategoryMatcher', 'ProductMaster', 'InventoryMaster'],
  },
  // FBA Inventory and Multi-Channel Fulfillment.
  { code: 'amazon-fulfillment', label: 'Amazon Fulfillment', access: 'write', capabilities: ['FulfillmentExecutor'] },
];

/** What a probe found: the response, or the 403 that refused it. */
type ProbeOutcome = AmazonSpApiResponse<unknown> | AmazonApiError;

export class AmazonConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly cache?: CachePort,
    private readonly factory: IAmazonAdapterFactory = new AmazonAdapterFactory(),
  ) {}

  async test(connection: Connection, credentialsResolver: CredentialsResolverPort): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const resolution = await this.factory.resolve(
        connection,
        credentialsResolver,
        createAmazonPacedFetch(this.http, connection),
        this.cache,
      );
      const { client, config } = resolution;

      if (config.environment === 'sandbox') {
        const response = await client.get<AmazonMarketplaceParticipationsResponse>(
          AMAZON_MARKETPLACE_PARTICIPATIONS_PATH,
        );
        return {
          success: true,
          status: response.status,
          message: 'Connected to the Amazon sandbox. Marketplaces are not checked there: it answers canned data.',
          latencyMs: Date.now() - startedAt,
        };
      }

      const declared = requiredPermissionsFor(config);
      const required = selectRequiredPermissions(declared, connection.enabledCapabilities);
      const outcomes = new Map<string, ProbeOutcome>(
        await Promise.all(
          required.map(async (p): Promise<[string, ProbeOutcome]> => [p.code, await probe(client, config, p.code)]),
        ),
      );
      const answered = [...outcomes.values()].filter((o): o is AmazonSpApiResponse<unknown> => !(o instanceof AmazonApiError));
      const refused = [...outcomes.values()].filter((o): o is AmazonApiError => o instanceof AmazonApiError);
      if (answered.length === 0 && refused.length > 0) {
        // Every probe refused: as likely a bad grant as a missing role.
        throw refused[0];
      }
      const latencyMs = Date.now() - startedAt;

      const participations = outcomes.get('selling-partner-insights');
      let passed: ConnectionTestResult = {
        success: true,
        status: answered[0]?.status,
        message: `Connected. Selling in ${config.marketplaceIds.join(', ')}`,
        latencyMs,
      };
      if (participations !== undefined && !(participations instanceof AmazonApiError)) {
        const participating = readParticipatingIds(participations.data as AmazonMarketplaceParticipationsResponse);
        const missing = config.marketplaceIds.filter((id) => !participating.has(id));
        if (missing.length > 0) {
          return {
            success: false,
            status: participations.status,
            message: `Credentials work, but this seller does not sell in: ${missing.join(', ')}`,
            latencyMs,
          };
        }
        passed = { ...passed, status: participations.status };
      }

      const report = buildPermissionReport(
        declared,
        connection.enabledCapabilities,
        (p) => {
          const outcome = outcomes.get(p.code);
          return outcome !== undefined && !(outcome instanceof AmazonApiError);
        },
        uncheckedRoles(connection.enabledCapabilities, config),
      );
      const result = withPermissionReport(passed, report);
      return result.success
        ? result
        : {
            ...result,
            message: `${result.message}. Probably a missing role; a 403 can also mean a refresh token minted before the roles were added (authorize the app again).`,
          };
    } catch (error) {
      return toFailure(error, Date.now() - startedAt);
    }
  }
}

/** The declared roles, with Amazon Fulfillment also required by FBA stock reads. */
function requiredPermissionsFor(config: AmazonConnectionConfig): readonly RequiredPermission[] {
  if (config.fbaLocationId === undefined) {
    return AMAZON_REQUIRED_PERMISSIONS;
  }
  return AMAZON_REQUIRED_PERMISSIONS.map((p) =>
    p.code === 'amazon-fulfillment' ? { ...p, capabilities: [...p.capabilities, 'InventoryMaster'] } : p,
  );
}

/** One read-only GET per role, the cheapest the role's APIs offer. */
function probe(client: AmazonSpApiClient, config: AmazonConnectionConfig, code: string): Promise<ProbeOutcome> {
  const marketplaceId = resolveCatalogueMarketplaceId(config);
  const request = (): Promise<AmazonSpApiResponse<unknown>> => {
    switch (code) {
      case 'inventory-and-order-tracking':
        return client.get('/orders/2026-01-01/orders', {
          marketplaceIds: config.marketplaceIds,
          lastUpdatedAfter: new Date(amazonLatestQueryableMs(new Date())).toISOString(),
          maxResultsPerPage: 1,
        });
      case 'product-listing':
        return client.get('/definitions/2020-09-01/productTypes', { marketplaceIds: [marketplaceId] });
      case 'amazon-fulfillment':
        return client.get('/fba/inventory/v1/summaries', {
          granularityType: 'Marketplace',
          granularityId: marketplaceId,
          marketplaceIds: [marketplaceId],
        });
      default: // 'selling-partner-insights'
        return client.get(AMAZON_MARKETPLACE_PARTICIPATIONS_PATH);
    }
  };
  return request().catch((error: unknown) => {
    // Only a 403 can be a missing role; anything else fails the whole test.
    if (error instanceof AmazonApiError && error.statusCode === 403) {
      return error;
    }
    throw error;
  });
}

/** Roles whose absence no error shows before first use. */
function uncheckedRoles(
  enabledCapabilities: readonly string[] | undefined,
  config: AmazonConnectionConfig,
): UncheckedPermission[] {
  const ordersOn =
    enabledCapabilities === undefined || enabledCapabilities.length === 0 || enabledCapabilities.includes('OrderSource');
  if (!ordersOn) {
    return [];
  }
  return [
    // Without it Amazon omits the buyer's name and address, with no 403.
    { kind: 'buyer-data-role', label: 'Direct-to-Consumer Shipping' },
    // The refund feed is a write: nothing to GET.
    ...(config.refundsEnabled === true ? [{ kind: 'key-permissions' as const, label: 'Payment Initiation' }] : []),
  ];
}

function readParticipatingIds(data: AmazonMarketplaceParticipationsResponse): Set<string> {
  const ids = new Set<string>();
  for (const entry of data.payload ?? []) {
    const id = entry.marketplace?.id;
    if (typeof id === 'string' && entry.participation?.isParticipating !== false) {
      ids.add(id);
    }
  }
  return ids;
}

function toFailure(error: unknown, latencyMs: number): ConnectionTestResult {
  if (error instanceof AmazonAuthenticationError) {
    return {
      success: false,
      status: 401,
      outcome: 'unauthorized',
      message: 'Amazon refused the credentials. Check the client id and secret, or authorize the app again.',
      latencyMs,
    };
  }
  if (error instanceof AmazonApiError && error.statusCode === 429) {
    // `getMarketplaceParticipations` allows 0.016 req/s, burst 15 (Sellers API v1 model).
    return {
      success: false,
      status: 429,
      message: 'Amazon allows about one connection test a minute. Try again shortly.',
      latencyMs,
    };
  }
  if (error instanceof AmazonApiError && error.statusCode === 403) {
    // The token was just minted, so a 403 is not a rejected credential (see
    // the auth-failure classifier): a missing role, or a refresh token minted
    // before the roles were added.
    return {
      success: false,
      status: 403,
      outcome: 'misconfigured',
      message:
        'Amazon refused every call: the app probably lacks a role for these APIs, or the refresh token predates the roles. Add the roles in Developer Central, then authorize the app again.',
      latencyMs,
    };
  }
  if (error instanceof AmazonApiError) {
    return { success: false, status: error.statusCode, message: error.message, latencyMs };
  }
  if (error instanceof AmazonConfigException) {
    return { success: false, status: undefined, outcome: 'misconfigured', message: error.message, latencyMs };
  }
  if (error instanceof AmazonNetworkError) {
    return {
      success: false,
      status: undefined,
      outcome: error.timedOut ? 'timeout' : 'unreachable',
      message: 'Amazon could not be reached (network error)',
      latencyMs,
    };
  }
  return { success: false, status: undefined, message: 'Amazon connection test failed', latencyMs };
}
