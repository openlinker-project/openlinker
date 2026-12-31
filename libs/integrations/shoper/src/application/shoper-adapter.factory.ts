/**
 * Shoper Adapter Factory
 *
 * Per-connection factory for Shoper capability adapters. Resolves the
 * connection's `baseUrl` and Bearer token, builds ONE `ShoperHttpClient` over
 * the connection-bound transport, and constructs the capability adapters on
 * top of it. Credentials are resolved here, per call - never in a constructor
 * and never cached across connections.
 *
 * `getCapabilityAdapter` builds a fresh adapter bag on every call and memoises
 * nothing, so the shop-context request (`application-config`) would be repeated
 * once per resolution - one extra request per product job against a budget of
 * about 10 requests per second per SHOP, shared by every token and integration
 * on it (see `SHOPER_DEFAULT_RATE_LIMIT`). The host cache, when wired, carries
 * it between resolutions for a few minutes (see `ShoperShopContextProvider`).
 *
 * @module libs/integrations/shoper/src/application
 */
import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { CachePort } from '@openlinker/shared';
import type { FetchLike } from '@openlinker/shared/http';

import { ShoperConfigException } from '../domain/exceptions/shoper-config.exception';
import { parseShoperBaseUrl } from '../domain/policies/shoper-base-url.policy';
import type { ShoperCredentials } from '../domain/types/shoper-credentials.types';
import { ShoperOrderProcessorAdapter } from '../infrastructure/adapters/order-processor/shoper-order-processor.adapter';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import { ShoperOrderOptionsProvider } from '../infrastructure/shop-context/shoper-order-options.provider';
import type { ShoperCustomerProvisioner } from '../infrastructure/provisioners/shoper-customer.provisioner';
import { ShoperInventoryMasterAdapter } from '../infrastructure/adapters/inventory-master/shoper-inventory-master.adapter';
import { ShoperOrderSourceAdapter } from '../infrastructure/adapters/order-source/shoper-order-source.adapter';
import { ShoperOrderReferenceProvider } from '../infrastructure/shop-context/shoper-order-reference.provider';
import { ShoperParcelShippingRefusalProvider } from '../infrastructure/shop-context/shoper-parcel-shipping-refusal.provider';
import { ShoperOptionWriteGuard } from '../infrastructure/adapters/product-publisher/shoper-option-write.guard';
import { ShoperProductPublisherAdapter } from '../infrastructure/adapters/product-publisher/shoper-product-publisher.adapter';
import { ShoperProductMasterAdapter } from '../infrastructure/adapters/product-master/shoper-product-master.adapter';
import { ShoperHttpClient } from '../infrastructure/http/shoper-http-client';
import { ShoperProductReader } from '../infrastructure/readers/shoper-product.reader';
import { ShoperShopContextProvider } from '../infrastructure/shop-context/shoper-shop-context.provider';
import { ShoperOptionTableProvider } from '../infrastructure/shop-context/shoper-option-table.provider';
import { ShoperTaxTableProvider } from '../infrastructure/shop-context/shoper-tax-table.provider';

export interface ShoperAdapters {
  readonly productMaster: ShoperProductMasterAdapter;
  readonly inventoryMaster: ShoperInventoryMasterAdapter;
  readonly productPublisher: ShoperProductPublisherAdapter;
  /** Needs only the HTTP client and shop context, so it is always present. */
  readonly orderSource: ShoperOrderSourceAdapter;
  /** Absent when the plugin was built without its Nest-provided dependencies. */
  readonly orderProcessor: ShoperOrderProcessorAdapter | null;
}

export class ShoperAdapterFactory {
  /** Connections already warned about a shop that keeps its own stock; see the order processor. */
  private readonly warnedStockFlagConnections = new Set<string>();

  async createAdapters(
    connection: Connection,
    identifierMapping: IdentifierMappingPort,
    credentialsResolver: CredentialsResolverPort,
    fetchImpl: FetchLike,
    cache?: CachePort,
    customerProvisioner?: ShoperCustomerProvisioner,
    mappingConfig?: IMappingConfigService,
  ): Promise<ShoperAdapters> {
    const base = parseShoperBaseUrl((connection.config ?? {}).baseUrl);
    if (!base.ok) {
      throw new ShoperConfigException(connection.id, base.issues.join('; '));
    }
    if (!connection.credentialsRef) {
      throw new ShoperConfigException(connection.id, 'no stored credentials');
    }

    const credentials = await credentialsResolver.get<ShoperCredentials>(connection.credentialsRef);
    if (typeof credentials.token !== 'string' || credentials.token.trim().length === 0) {
      throw new ShoperConfigException(connection.id, 'stored credentials have no API token');
    }

    const client = new ShoperHttpClient({ host: base.host, token: credentials.token }, fetchImpl);
    const shopContext = new ShoperShopContextProvider(client, base.host, {
      cache,
      cacheKey: `shoper:shop-context:${connection.id}:${base.host}`,
    });

    // ONE product reader for the bag: ProductMaster and InventoryMaster read the
    // same `GET /products/:id`, so within one resolution the request is made
    // once. That saving is per BAG only - `getCapabilityAdapter` builds a fresh
    // bag on every call, so a product sync and an inventory sync each read the
    // product themselves. Reporting a deletion identically from both does not
    // rest on sharing the instance; it rests on both going through this class.
    const productReader = new ShoperProductReader(client, connection.id);
    const taxTable = new ShoperTaxTableProvider(client);
    // Through the host cache: the bag is rebuilt per call, so a per-instance memo
    // alone would re-read these tables in every order job. One instance serves
    // both order roles, which read the same status table.
    const orderReference = new ShoperOrderReferenceProvider(client, {
      cache,
      keyPrefix: `shoper:order-reference:${connection.id}:${base.host}`,
    });
    // Also through the host cache, for the same reason: a parcel method Shoper
    // refused must stay remembered across the per-call bags, or every dispatch
    // pays the refused POST again. One instance serves both order roles.
    const parcelShippingRefusals = new ShoperParcelShippingRefusalProvider({
      cache,
      keyPrefix: `shoper:parcel-shipping-refusal:${connection.id}:${base.host}`,
    });

    return {
      productMaster: new ShoperProductMasterAdapter(
        client,
        identifierMapping,
        shopContext,
        taxTable,
        new ShoperOptionTableProvider(client),
        connection,
        productReader,
      ),
      inventoryMaster: new ShoperInventoryMasterAdapter(
        client,
        identifierMapping,
        shopContext,
        productReader,
        connection,
      ),
      productPublisher: new ShoperProductPublisherAdapter(client, shopContext, connection, {
        optionTable: new ShoperOptionTableProvider(client),
        // Per SHOP, like the rate-limit bucket: two connections to one shop share its options.
        optionWriteGuard: new ShoperOptionWriteGuard(cache, `shoper:variant-options-write:${base.host}`),
        identifierMapping,
      }),
      orderSource: new ShoperOrderSourceAdapter(
        client,
        orderReference,
        shopContext,
        connection,
        parcelShippingRefusals,
      ),
      orderProcessor:
        customerProvisioner === undefined
          ? null
          : new ShoperOrderProcessorAdapter(
              client,
              identifierMapping,
              customerProvisioner,
              taxTable,
              new ShoperOrderOptionsProvider(client),
              shopContext,
              connection,
              mappingConfig,
              this.warnedStockFlagConnections,
              orderReference,
              parcelShippingRefusals,
            ),
    };
  }
}
