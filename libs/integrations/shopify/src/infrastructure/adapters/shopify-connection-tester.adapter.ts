/**
 * Shopify Connection Tester
 *
 * "Test connection": obtains the token (minting or refreshing it when the
 * mode needs to), reads the app's granted scopes, then the shop and the
 * location OpenLinker will work against, and reports shop name, currency,
 * whether prices include tax, and the location name. A configured location the
 * shop does not list fails naming `locationId` (K06).
 *
 * Permissions (#4459): the granted scopes are compared with
 * `SHOPIFY_REQUIRED_PERMISSIONS`, scoped by the enabled capabilities, and every
 * missing one is named in one run, because Shopify refuses an unscoped field
 * only on the first job that needs it. Protected customer data approval has no
 * API to read it, so a connection with Order source reads one order: Shopify
 * answers a field the app is not approved for with an error naming it. A store
 * with no orders cannot tell, so the approval is reported as unchecked. Every
 * request here is a query; nothing is written.
 *
 * A refused token request is told apart by its grant error (K02, K03, G03):
 * an app not installed on the store, a store in another organization (client
 * credentials cannot reach it, OAuth is needed), or a wrong client id/secret.
 *
 * Stale webhook secret (#3981): webhooks are verified with a COPY of the app
 * client secret, stored when webhooks were configured. When the client secret
 * in the connection credentials changes afterwards, every delivery fails its
 * signature until webhooks are configured again; the test says so rather than
 * reporting a plain OK.
 *
 * Goes through the connection-bound transport like every other call (#1810).
 *
 * @module libs/integrations/shopify/src/infrastructure/adapters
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
import type { CachePort } from '@openlinker/shared';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';
import type { ConnectionRateLimit } from '@openlinker/shared/rate-limit';
import type { WebhookSecretProviderPort } from '@openlinker/core/integrations';

import { ShopifyApiError } from '../../domain/exceptions/shopify-api.error';
import { ShopifyConfigException } from '../../domain/exceptions/shopify-config.exception';
import { ShopifyGraphqlError } from '../../domain/exceptions/shopify-graphql.error';
import { ShopifyNetworkError } from '../../domain/exceptions/shopify-network.error';
import { isShopifyScopeGranted } from '../../domain/policies/shopify-scopes.policy';
import { resolveShopifyRateLimitBucketKey } from '../../domain/policies/shopify-rate-limit-bucket.policy';
import type { ShopifyGraphqlClient } from '../http/shopify-graphql-client';
import { buildShopifyClient, type ShopifyClientRuntime } from '../http/shopify-client.builder';
import { ShopifyShopContextProvider, type ShopifyShopContext } from '../shop-context/shopify-shop-context.provider';
import {
  SHOPIFY_OPTIONAL_SCOPE_EFFECTS,
  SHOPIFY_OPTIONAL_SCOPES,
  type SHOPIFY_PUBLISHER_SCOPES,
  type SHOPIFY_REQUIRED_SCOPES,
} from '../../shopify.constants';
import { SHOPIFY_WEBHOOK_PROVIDER } from '../../domain/types/shopify-webhook.types';

type ShopifyScope =
  | (typeof SHOPIFY_REQUIRED_SCOPES)[number]
  | (typeof SHOPIFY_PUBLISHER_SCOPES)[number]
  | (typeof SHOPIFY_OPTIONAL_SCOPES)[number];

/**
 * Which capabilities' adapters use each scope. Typed over every requested
 * scope, so a scope added to the constants cannot be left unscoped here.
 * `read_locations` is always needed: every adapter works against the
 * connection's location, and this test reads it too.
 */
const SHOPIFY_SCOPE_CAPABILITIES: Readonly<Record<ShopifyScope, readonly string[]>> = {
  read_locations: [],
  read_products: ['ProductMaster', 'InventoryMaster', 'ProductPublisher', 'CategoryProvisioner', 'OfferManager', 'OrderProcessorManager'],
  write_products: ['ProductPublisher', 'CategoryProvisioner'],
  read_inventory: ['InventoryMaster', 'OfferManager', 'ProductPublisher'],
  write_inventory: ['InventoryMaster', 'OfferManager', 'ProductPublisher'],
  read_orders: ['OrderSource', 'OrderProcessorManager'],
  write_orders: ['OrderSource', 'OrderProcessorManager'],
  read_customers: ['OrderSource'],
  write_order_edits: ['OrderProcessorManager'],
  read_returns: ['OrderSource'],
  write_returns: ['OrderSource'],
  read_merchant_managed_fulfillment_orders: ['OrderSource', 'OrderProcessorManager'],
  write_merchant_managed_fulfillment_orders: ['OrderSource', 'OrderProcessorManager'],
  read_publications: ['ProductPublisher'],
  write_publications: ['ProductPublisher'],
  write_draft_orders: ['ProductMaster'],
  read_shipping: ['OrderSource', 'OrderProcessorManager'],
  read_all_orders: ['OrderSource'],
};

const OPTIONAL_SCOPES: ReadonlySet<string> = new Set(SHOPIFY_OPTIONAL_SCOPES);

/** Protected customer data approval: not a scope, so it is checked by reading one order. */
const PROTECTED_CUSTOMER_DATA: RequiredPermission = {
  code: 'protected_customer_data',
  label: 'Protected customer data',
  access: 'read',
  capabilities: ['OrderSource'],
};

/**
 * What the connection needs granted on Shopify. A scope's label is its handle,
 * which is how the Dev Dashboard lists it.
 */
export const SHOPIFY_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  ...(Object.keys(SHOPIFY_SCOPE_CAPABILITIES) as ShopifyScope[]).map(
    (scope): RequiredPermission => ({
      code: scope,
      label: scope,
      access: scope.startsWith('write_') ? 'write' : 'read',
      capabilities: SHOPIFY_SCOPE_CAPABILITIES[scope],
      ...(OPTIONAL_SCOPES.has(scope) ? { optional: true } : {}),
    }),
  ),
  PROTECTED_CUSTOMER_DATA,
];

const SCOPES_QUERY = `query OlConnectionTestScopes {
  currentAppInstallation { accessScopes { handle } }
}`;

interface ScopesQuery {
  readonly currentAppInstallation: {
    readonly accessScopes: ReadonlyArray<{ readonly handle: string }>;
  };
}

/** The protected fields the order source reads (ORDER_FIELDS), on one order. */
const PROTECTED_DATA_PROBE_QUERY = `query OlConnectionTestProtectedData {
  orders(first: 1) { nodes { id email phone customer { id } shippingAddress { address1 } } }
}`;

interface ProtectedDataProbeQuery {
  readonly orders: { readonly nodes: ReadonlyArray<{ readonly id: string }> };
}

type ProtectedDataAnswer = 'approved' | 'not-approved' | 'unknown';

/**
 * Reads one order's protected fields. Shopify answers a field the app is not
 * approved for with an error naming it; any other error is not about the
 * approval and fails the test as before. No order means nothing to read.
 */
async function probeProtectedCustomerData(client: ShopifyGraphqlClient): Promise<ProtectedDataAnswer> {
  try {
    const data = await client.query<ProtectedDataProbeQuery>(PROTECTED_DATA_PROBE_QUERY);
    return data.orders.nodes.length === 0 ? 'unknown' : 'approved';
  } catch (error) {
    if (error instanceof ShopifyGraphqlError && error.isProtectedDataNotApproved()) {
      return 'not-approved';
    }
    throw error;
  }
}

/** Operator-facing sentence for a refused token request, keyed by the grant error code. */
export function describeShopifyTokenRefusal(grantError: string | null): string {
  switch (grantError) {
    case 'app_not_installed':
      return 'The Shopify app is not installed on this store - install it from the Dev Dashboard, then test again';
    case 'shop_not_permitted':
      return 'This store is outside the app\'s organization, so client credentials cannot reach it - connect it with OAuth instead';
    case 'invalid_grant':
      return 'Shopify no longer accepts the OAuth grant - reconnect the store with OAuth';
    case 'invalid_client':
    case 'application_cannot_be_found':
    case 'unauthorized_client':
      return 'Shopify did not accept the app client id and secret - check both';
    default:
      return 'Shopify refused the token request - check the app client id and secret, and that the app is installed on the store';
  }
}

/** A passing test still names an optional scope the app lacks, and what it switches off. */
function describeMissingOptionalScopes(missing: readonly string[]): string {
  if (missing.length === 0) {
    return '';
  }
  const effects = missing.map(
    (scope) =>
      `${scope} (${SHOPIFY_OPTIONAL_SCOPE_EFFECTS[scope as keyof typeof SHOPIFY_OPTIONAL_SCOPE_EFFECTS] ?? 'optional'})`,
  );
  return `. The app lacks optional scopes until granted: ${effects.join('; ')}`;
}

function describeShop(context: ShopifyShopContext | null): string {
  return context === null
    ? 'OK - connected to the store'
    : `OK - ${context.shopName} (${context.currencyCode}, prices ` +
        `${context.taxesIncluded ? 'include' : 'exclude'} tax, location ${context.locationName})`;
}

export class ShopifyConnectionTesterAdapter implements ConnectionTesterPort {
  private readonly logger = new Logger(ShopifyConnectionTesterAdapter.name);

  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly defaultRateLimit: ConnectionRateLimit | undefined,
    private readonly cache: CachePort | undefined,
    private readonly runtime: ShopifyClientRuntime,
    private readonly webhookSecrets?: WebhookSecretProviderPort,
  ) {}

  async test(connection: Connection, credentialsResolver: CredentialsResolverPort): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const elapsed = (): number => Date.now() - startedAt;
    try {
      const { config, client } = await buildShopifyClient(
        connection,
        credentialsResolver,
        this.http.forConnection(connection, this.defaultRateLimit, {
          bucketKey: resolveShopifyRateLimitBucketKey(connection),
        }),
        this.cache,
        this.runtime,
      );
      // The scopes first: the query needs none, so it proves the token, and
      // tells whether the location read below is allowed.
      const scopes = await client.query<ScopesQuery>(SCOPES_QUERY);
      const granted = new Set(scopes.currentAppInstallation.accessScopes.map((s) => s.handle));
      const enabled = connection.enabledCapabilities;
      const applicable = selectRequiredPermissions(SHOPIFY_REQUIRED_PERMISSIONS, enabled);
      const scopesComplete = applicable.every(
        (p) => p === PROTECTED_CUSTOMER_DATA || p.optional === true || isShopifyScopeGranted(p.code, granted),
      );
      const probeProtectedData = applicable.includes(PROTECTED_CUSTOMER_DATA) && scopesComplete;
      const [context, protectedData] = await Promise.all([
        isShopifyScopeGranted('read_locations', granted)
          ? new ShopifyShopContextProvider(
              client,
              connection.id,
              config.locationGid,
              // No cache: a test must read the shop as it is now, not a context
              // cached before the operator fixed the config.
              undefined,
            ).get()
          : Promise.resolve(null),
        probeProtectedData ? probeProtectedCustomerData(client) : Promise.resolve<ProtectedDataAnswer>('unknown'),
      ]);
      // Without the order scopes the one-order read cannot tell, so the approval
      // is listed as unchecked rather than left out.
      const unchecked: UncheckedPermission[] =
        applicable.includes(PROTECTED_CUSTOMER_DATA) && protectedData === 'unknown'
          ? [{ kind: 'buyer-data-role', label: PROTECTED_CUSTOMER_DATA.label }]
          : [];
      const report = buildPermissionReport(
        SHOPIFY_REQUIRED_PERMISSIONS,
        enabled,
        (p) => (p === PROTECTED_CUSTOMER_DATA ? protectedData !== 'not-approved' : isShopifyScopeGranted(p.code, granted)),
        unchecked,
      );
      return withPermissionReport(
        {
          success: true,
          message:
            describeShop(context) +
            describeMissingOptionalScopes(report.optional.map((p) => p.code)) +
            (await this.describeStaleWebhookSecret(connection, credentialsResolver)),
          latencyMs: elapsed(),
        },
        report,
      );
    } catch (error) {
      return this.toFailure(error, connection.id, elapsed());
    }
  }

  /**
   * A sentence when the webhook secret no longer matches the client secret, or
   * '' when it matches, webhooks are not configured, or it cannot be checked.
   */
  private async describeStaleWebhookSecret(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<string> {
    if (this.webhookSecrets === undefined || connection.config?.webhooksConfigured !== true || !connection.credentialsRef) {
      return '';
    }
    try {
      const credentials = await credentialsResolver.get<{ clientSecret?: unknown }>(connection.credentialsRef);
      const clientSecret = typeof credentials.clientSecret === 'string' ? credentials.clientSecret.trim() : '';
      if (clientSecret.length === 0) {
        return '';
      }
      const stored = (await this.webhookSecrets.has(SHOPIFY_WEBHOOK_PROVIDER, connection.id))
        ? await this.webhookSecrets.getSecret(SHOPIFY_WEBHOOK_PROVIDER, connection.id)
        : '';
      return stored === clientSecret
        ? ''
        : '. Webhooks will be refused: the app client secret changed since they were configured - ' +
            'configure webhooks again';
    } catch (error) {
      this.logger.warn('Shopify webhook secret could not be checked', {
        connectionId: connection.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return '';
    }
  }

  private toFailure(error: unknown, connectionId: string, latencyMs: number): ConnectionTestResult {
    if (error instanceof ShopifyConfigException) {
      return { success: false, message: error.message, latencyMs };
    }
    if (error instanceof ShopifyApiError) {
      const message = error.isTokenRequestRefused()
        ? describeShopifyTokenRefusal(error.grantError)
        : error.statusCode === 401
          ? 'Shopify rejected the access token - replace it, or reconnect the store'
          : error.statusCode === 402
            ? 'The Shopify store is frozen (unpaid plan)'
            : error.statusCode === 404
              ? 'Shopify Admin API not found - verify the store domain'
              : `Shopify returned HTTP ${error.statusCode}`;
      return { success: false, status: error.statusCode, message, latencyMs };
    }
    if (error instanceof ShopifyGraphqlError) {
      const message = error.isInvalidToken()
        ? 'Shopify rejected the access token - replace it, or reconnect the store'
        : error.isAccessDenied()
          ? `The Shopify app was refused access: ${error.messages.join('; ').slice(0, 300)}`
          : error.message;
      return { success: false, message, latencyMs };
    }
    if (error instanceof ShopifyNetworkError) {
      this.logger.warn('Shopify connection test failed', { connectionId, error: error.message });
      return {
        success: false,
        message: error.timedOut ? 'Shopify did not respond in time' : error.message,
        latencyMs,
      };
    }
    const message = error instanceof Error ? error.message : 'Shopify connection test failed';
    this.logger.warn('Shopify connection test failed unexpectedly', { connectionId, error: message });
    return { success: false, message, latencyMs };
  }
}
