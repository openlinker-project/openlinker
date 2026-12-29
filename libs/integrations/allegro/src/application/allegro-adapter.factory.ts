/**
 * Allegro Adapter Factory
 *
 * Creates Allegro adapter instances from Connection entities. Validates
 * configuration, resolves credentials, and injects all dependencies.
 *
 * @module libs/integrations/allegro/src/application
 * @implements {IAllegroAdapterFactory}
 */
import type {
  IAllegroAdapterFactory,
  AllegroAdapters,
} from './interfaces/allegro-adapter.factory.interface';
import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { CustomerIdentityResolverPort } from '@openlinker/core/customers';
import type { AllegroConnectionConfig } from '../domain/types/allegro-config.types';
import { AllegroEnvironmentValues } from '../domain/types/allegro-config.types';
import type { AllegroCredentials } from '../domain/types/allegro-credentials.types';
import { AllegroConfigException } from '../domain/exceptions/allegro-config.exception';
import { AllegroHttpClient } from '../infrastructure/http/allegro-http-client';
import { AllegroConnectionTokenState } from '../infrastructure/http/allegro-connection-token-state';
import {
  getAllegroWebBaseUrl,
  getAllegroRestApiBaseUrl,
} from '../infrastructure/http/allegro-hosts';
import type { QuantityPollConfig } from '../infrastructure/adapters/allegro-offer-manager.adapter';
import { AllegroOfferManagerAdapter } from '../infrastructure/adapters/allegro-offer-manager.adapter';
import { AllegroOrderSourceAdapter, AllegroRefundingOrderSourceAdapter } from '../infrastructure/adapters/allegro-order-source.adapter';
import { AllegroDeliveryShippingAdapter } from '../infrastructure/adapters/allegro-delivery-shipping.adapter';
import type { TokenRefreshResult } from '../infrastructure/http/allegro-http-client.types';
import type { AllegroTokenRefreshService } from '../infrastructure/token-refresh/allegro-token-refresh.service';
import { Logger } from '@openlinker/shared/logging';
import type { CachePort } from '@openlinker/shared';
import type { FetchLike } from '@openlinker/shared/http';
import type { AllegroQuantityCommandRepositoryPort } from '../domain/ports/allegro-quantity-command-repository.port';

/**
 * Allegro Adapter Factory
 *
 * Creates and configures Allegro adapter instances.
 */
export class AllegroAdapterFactory implements IAllegroAdapterFactory {
  private readonly logger = new Logger(AllegroAdapterFactory.name);

  constructor(
    // Retained on the constructor for backwards-compat with existing NestJS
    // wiring. The post-#328 adapters do not consume the customer identity
    // resolver directly — identity resolution lives in OrderIngestionService.
    _customerIdentityResolver?: CustomerIdentityResolverPort,
    private readonly tokenRefreshService?: AllegroTokenRefreshService,
    private readonly commandRepository?: AllegroQuantityCommandRepositoryPort,
    private readonly quantityPollConfig?: Partial<QuantityPollConfig>,
    /** Distributed cache for category parameters (#410). Optional; missing → no caching. */
    private readonly cache?: CachePort,
    /** TTL override for the category parameters cache in seconds. Defaults to 24h. */
    private readonly catParamsTtlSec?: number
  ) {
    void _customerIdentityResolver;
  }

  async createAdapters(
    connection: Connection,
    identifierMapping: IdentifierMappingPort,
    credentialsResolver: CredentialsResolverPort,
    fetchImpl: FetchLike
  ): Promise<AllegroAdapters> {
    this.logger.debug(`Creating Allegro adapters for connection: ${connection.id}`);

    // Validate and parse config
    const config = this.validateConfig(connection);

    // Resolve credentials
    const credentials = await this.resolveCredentials(connection, credentialsResolver);

    // Determine API + upload base URLs
    const apiBaseUrl = config.apiBaseUrl || getAllegroRestApiBaseUrl(config.environment);
    const uploadBaseUrl = config.uploadBaseUrl || this.getDefaultUploadBaseUrl(config.environment);
    // #464 — public buyer-facing storefront, used by `OfferReader.getOffer` to
    // synthesise a marketplace-side URL the operator can open in a new tab. The
    // storefront lives on the same `allegro.pl` web host as the OAuth surface.
    const storefrontBaseUrl = getAllegroWebBaseUrl(config.environment);

    // Create token refresh callback if token refresh service is available.
    // We forward both accessToken and expiresAt so the HTTP client can update
    // its cached expiry and avoid immediately re-triggering a proactive
    // refresh on the next request.
    const tokenRefreshCallback = this.tokenRefreshService
      ? async (_connectionId: string): Promise<TokenRefreshResult> => {
          const refreshResponse = await this.tokenRefreshService!.refreshToken(
            connection,
            credentialsResolver
          );
          return {
            accessToken: refreshResponse.accessToken,
            expiresAt: refreshResponse.expiresAt,
          };
        }
      : undefined;

    // One token state shared between both HTTP clients so a refresh triggered
    // by either client is immediately visible to the other (no wasted 401
    // round-trip on the sibling client after rotation).
    const tokenState = new AllegroConnectionTokenState(
      connection.id,
      credentials,
      tokenRefreshCallback
    );

    // Two HTTP clients per connection — one for api.allegro.pl, one for
    // upload.allegro.pl. They differ only in base URL: both share the token
    // state above AND the single connection-bound transport, so image uploads
    // and REST calls pace against one bucket rather than one each. See
    // ADR-038 § "The cap is per connection".
    const httpClient = new AllegroHttpClient(connection.id, apiBaseUrl, tokenState, fetchImpl);
    const uploadHttpClient = new AllegroHttpClient(
      connection.id,
      uploadBaseUrl,
      tokenState,
      fetchImpl
    );

    // The offer-manager adapter needs both clients (api for offer CRUD,
    // upload for `POST /sale/images`). The order-source adapter only ever
    // talks to the api host.
    const offerManagerAdapter = new AllegroOfferManagerAdapter(
      connection.id,
      httpClient,
      uploadHttpClient,
      identifierMapping,
      connection,
      this.commandRepository,
      this.quantityPollConfig,
      this.cache,
      this.catParamsTtlSec,
      // #430 — connection-level seller defaults sourced from
      // `Connection.config.sellerDefaults`, at the config ROOT. The frontend's
      // batch precondition (`allegro-offer-validation.ts`) reads the same root
      // path, so the two agree; an earlier comment here named a nested
      // `config.allegro.sellerDefaults` that nothing has ever read, and an
      // operator following it configures a key the gate cannot see.
      // Passed through unparsed
      // (the API DTO layer validates province enum / postcode regex /
      // discriminated safetyInformation before persistence). Undefined when
      // operator hasn't configured them yet — adapter throws
      // `OfferCreateRejectedException` on the first offer attempt.
      config.sellerDefaults,
      storefrontBaseUrl,
      // #2063 — sandbox and production publish different category trees, so the
      // adapter declares a distinct `TaxonomyOwner` per environment. Validated
      // required above, so it is always a concrete value here.
      config.environment
    );
    // #4624 E2: refunds go to Allegro only on a connection that opted in.
    const orderSourceAdapter = config.refundsEnabled === true
      ? new AllegroRefundingOrderSourceAdapter(connection.id, httpClient, connection)
      : new AllegroOrderSourceAdapter(connection.id, httpClient, connection);

    // #833 — Allegro Delivery / Allegro One source-brokered shipping. Uses the
    // api host client; hosted on the same (source) connection, which is what
    // makes it a valid `source_brokered` processor under #832's topology rule.
    const shippingAdapter = new AllegroDeliveryShippingAdapter(
      connection.id,
      httpClient,
      connection,
    );

    this.logger.log(`Allegro adapters created successfully for connection: ${connection.id}`);

    return {
      offerManager: offerManagerAdapter,
      orderSource: orderSourceAdapter,
      shippingManager: shippingAdapter,
    };
  }

  /**
   * Get default image-upload base URL for environment.
   *
   * Allegro hosts image uploads on a separate domain (`upload.allegro.pl`)
   * from the rest of the API; the sandbox follows the same `*.allegrosandbox.pl`
   * naming pattern as the api host.
   */
  private getDefaultUploadBaseUrl(environment: string): string {
    switch (environment) {
      case 'sandbox':
        return 'https://upload.allegro.pl.allegrosandbox.pl';
      case 'production':
        return 'https://upload.allegro.pl';
      default:
        this.logger.warn(`Unknown environment: ${environment}, defaulting to sandbox`);
        return 'https://upload.allegro.pl.allegrosandbox.pl';
    }
  }

  /**
   * Validate and parse connection config
   */
  private validateConfig(connection: Connection): AllegroConnectionConfig {
    if (!connection.config) {
      throw new AllegroConfigException(
        `Connection ${connection.id} is missing config`,
        connection.id
      );
    }

    try {
      const config = connection.config as unknown as AllegroConnectionConfig;

      if (!config.environment) {
        throw new AllegroConfigException(
          `Connection ${connection.id} is missing environment in config`,
          connection.id
        );
      }

      if (!AllegroEnvironmentValues.includes(config.environment)) {
        throw new AllegroConfigException(
          `Connection ${connection.id} has invalid environment: ${config.environment}. Must be one of: ${AllegroEnvironmentValues.join(', ')}`,
          connection.id
        );
      }

      return config;
    } catch (error) {
      if (error instanceof AllegroConfigException) {
        throw error;
      }
      throw new AllegroConfigException(
        `Connection ${connection.id} has invalid config: ${(error as Error).message}`,
        connection.id
      );
    }
  }

  /**
   * Resolve credentials from credentialsRef
   */
  private async resolveCredentials(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort
  ): Promise<AllegroCredentials> {
    if (!connection.credentialsRef) {
      throw new AllegroConfigException(
        `Connection ${connection.id} is missing credentialsRef`,
        connection.id
      );
    }

    try {
      const credentials = await credentialsResolver.get<AllegroCredentials>(
        connection.credentialsRef
      );

      if (!credentials.accessToken) {
        throw new AllegroConfigException(
          `Connection ${connection.id} credentials are missing accessToken`,
          connection.id
        );
      }

      return credentials;
    } catch (error) {
      if (error instanceof AllegroConfigException) {
        throw error;
      }
      throw new AllegroConfigException(
        `Failed to resolve credentials for connection ${connection.id}: ${(error as Error).message}`,
        connection.id
      );
    }
  }
}
