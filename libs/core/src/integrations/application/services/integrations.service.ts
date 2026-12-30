/**
 * Integrations Service
 *
 * Implements adapter resolution and capability-based adapter lookup. Resolves
 * adapters for connections, validates capability support, and provides typed
 * adapter instances for use by application services.
 *
 * @module libs/core/src/integrations/application/services
 * @implements {IIntegrationsService}
 * @see {@link IIntegrationsService} for the interface
 * @see {@link ConnectionPort} for connection retrieval
 * @see {@link AdapterRegistryPort} for adapter registry
 */
import { Injectable } from '@nestjs/common';
import type { IIntegrationsService } from '../interfaces/integrations.service.interface';
import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  ConnectionPort,
  CONNECTION_PORT_TOKEN,
  ConnectionDisabledException,
  IdentifierMappingPort,
  IDENTIFIER_MAPPING_PORT_TOKEN,
} from '@openlinker/core/identifier-mapping';
import { Inject } from '@nestjs/common';
import type { AdapterMetadata } from '../../domain/types/adapter.types';
import { AdapterRegistryPort } from '../../domain/ports/adapter-registry.port';
import {
  ADAPTER_REGISTRY_TOKEN,
  ADAPTER_FACTORY_RESOLVER_TOKEN,
  CREDENTIALS_RESOLVER_TOKEN,
} from '../../integrations.tokens';
import { AdapterNotFoundException } from '../../domain/exceptions/adapter-not-found.exception';
import { CapabilityNotSupportedException } from '../../domain/exceptions/capability-not-supported.exception';
import { CapabilityNotEnabledException } from '../../domain/exceptions/capability-not-enabled.exception';
import { AdapterFactoryResolverService } from '../../infrastructure/adapters/adapter-factory-resolver.service';
import { CredentialsResolverPort } from '../../domain/ports/credentials-resolver.port';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class IntegrationsService implements IIntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(ADAPTER_REGISTRY_TOKEN)
    private readonly adapterRegistry: AdapterRegistryPort,
    @Inject(ADAPTER_FACTORY_RESOLVER_TOKEN)
    private readonly factoryResolver: AdapterFactoryResolverService,
    @Inject(IDENTIFIER_MAPPING_PORT_TOKEN)
    private readonly identifierMapping: IdentifierMappingPort,
    @Inject(CREDENTIALS_RESOLVER_TOKEN)
    private readonly credentialsResolver: CredentialsResolverPort
  ) {}

  async getAdapter(connectionId: string): Promise<{
    connection: Connection;
    metadata: AdapterMetadata;
  }> {
    this.logger.debug(`Resolving adapter metadata for connection: ${connectionId}`);

    // Resolve connection
    const connection = await this.connectionPort.get(connectionId);

    // Validate connection is not disabled. An archived connection (#3657) is
    // refused the same way: its credential is gone, and a stray job or history
    // link naming it must fail loudly rather than build an adapter.
    if (connection.status === 'disabled' || connection.status === 'archived') {
      this.logger.warn(
        `Attempted to resolve adapter for ${connection.status} connection: ${connectionId}`
      );
      throw new ConnectionDisabledException(connectionId, connection.status);
    }

    // Determine adapterKey
    const adapterKey =
      connection.adapterKey ??
      (await this.adapterRegistry.getDefaultAdapterKey(connection.platformType));
    this.logger.debug(
      `Resolved adapterKey: ${adapterKey}${connection.adapterKey ? ' (explicit)' : ` (derived from platformType: ${connection.platformType})`}`
    );

    // Load adapter metadata from registry. Per-capability adapter instances
    // are constructed via `getCapabilityAdapter` against the factory resolver
    // — there is no eager instance to fetch here (#574).
    const metadata = await this.adapterRegistry.getAdapterMetadata(adapterKey);

    this.logger.log(
      `Adapter resolved: ${adapterKey} for connection ${connectionId} (capabilities: ${metadata.supportedCapabilities.join(', ')})`
    );

    return {
      connection,
      metadata,
    };
  }

  async getCapabilityAdapter<T>(connectionId: string, capability: string): Promise<T> {
    this.logger.debug(`Resolving ${capability} adapter for connection: ${connectionId}`);

    const { connection, metadata } = await this.getAdapter(connectionId);

    // Validate capability support (adapter level)
    if (!metadata.supportedCapabilities.includes(capability)) {
      this.logger.warn(
        `Capability ${capability} not supported by adapter ${metadata.adapterKey} (supported: ${metadata.supportedCapabilities.join(', ')})`
      );
      throw new CapabilityNotSupportedException(metadata.adapterKey, capability);
    }

    // Validate capability is enabled on this specific connection
    if (!connection.enabledCapabilities.includes(capability)) {
      this.logger.warn(
        `Capability ${capability} disabled on connection ${connectionId} (enabled: ${connection.enabledCapabilities.join(', ') || '<none>'})`
      );
      throw new CapabilityNotEnabledException(connectionId, metadata.adapterKey, capability);
    }

    // Construct the capability adapter via the factory resolver. The
    // pre-#574 path had a fallback to a placeholder `{ adapterKey } as T`
    // here when no factory was registered, but every in-tree integration
    // registers its factory alongside its manifest, so the fallback was
    // dead in production — and the placeholder could never be called
    // through (every method on it was undefined). Failing loud is correct:
    // a metadata-without-factory state is a plugin-author bug that should
    // surface at the boot/dispatch boundary, not at the first method call
    // against an unusable adapter.
    this.logger.debug(`Creating ${capability} adapter for ${metadata.adapterKey}`);
    return this.factoryResolver.createCapabilityAdapter<T>(
      metadata.adapterKey,
      connection,
      capability,
      this.identifierMapping,
      this.credentialsResolver
    );
  }

  async resolveAdapterMetadata(params: {
    platformType: string;
    adapterKey?: string;
  }): Promise<AdapterMetadata> {
    const adapterKey =
      params.adapterKey ?? (await this.adapterRegistry.getDefaultAdapterKey(params.platformType));
    return this.adapterRegistry.getAdapterMetadata(adapterKey);
  }

  async listCapabilityAdapters<T>(filters: {
    capability: string;
    platformType?: string;
    lazy?: boolean;
    includeAllStatuses?: boolean;
  }): Promise<
    Array<{
      connectionId: string;
      connection: Connection;
      adapter: T;
      metadata: AdapterMetadata;
    }>
  > {
    this.logger.debug(
      `Listing ${filters.capability} adapters${filters.platformType ? ` (platform: ${filters.platformType})` : ''}${filters.lazy ? ' (lazy adapter construction)' : ''}${filters.includeAllStatuses ? ' (all statuses)' : ''}`
    );

    // List active connections by default (filter by platformType if
    // provided) — `includeAllStatuses` opts a caller into also seeing
    // disabled/error/needs_reauth connections, for reads that must report
    // ON a broken connection rather than silently skip it.
    const connectionFilters = {
      ...(!filters.includeAllStatuses && { status: 'active' as const }),
      ...(filters.platformType && { platformType: filters.platformType }),
    };
    const connections = await this.connectionPort.list(connectionFilters);

    this.logger.debug(`Found ${connections.length} active connection(s) to check`);

    const results: Array<{
      connectionId: string;
      connection: Connection;
      adapter: T;
      metadata: AdapterMetadata;
    }> = [];

    // For each connection, resolve adapter and metadata
    for (const connection of connections) {
      try {
        const adapterKey =
          connection.adapterKey ??
          (await this.adapterRegistry.getDefaultAdapterKey(connection.platformType));

        const metadata = await this.adapterRegistry.getAdapterMetadata(adapterKey);

        // Filter to only connections whose adapter supports AND whose operator
        // has enabled the requested capability on this connection.
        const adapterSupports = metadata.supportedCapabilities.includes(filters.capability);
        const connectionEnabled = connection.enabledCapabilities.includes(filters.capability);
        if (adapterSupports && connectionEnabled) {
          // Construct the capability adapter via the factory resolver.
          // Pre-#574 this path had a placeholder fallback when no factory was
          // registered or the factory threw `AdapterNotFoundException`. Both
          // branches are gone now: a missing factory at a registered
          // `adapterKey` is a plugin-author bug. `AdapterNotFoundException`
          // is caught by the outer try/catch (skip this connection); any
          // other configuration error continues to throw and abort the call.
          //
          // LAZY mode (#1206): the capability-narrowing predicate above is
          // identical in both modes, so the SET of returned connections is
          // unchanged. When `filters.lazy` is set, `adapter` becomes a memoized
          // getter that defers `createCapabilityAdapter` (incl. credential
          // resolution) until first access. Callers needing only `.connection`
          // (the scheduler `connectionFilter` fan-out) never trigger any adapter
          // construction; a caller that reads `.adapter` gets the same instance
          // the eager path builds (returned as the memoized construction
          // Promise). `OrderSyncService` and `ReturnCustodyService` do that
          // once they know which connections they need, so they await it and
          // handle `AdapterNotFoundException` themselves.
          if (filters.lazy) {
            results.push(
              this.buildLazyCapabilityEntry<T>(connection, metadata, adapterKey, filters.capability)
            );
          } else {
            this.logger.debug(
              `Creating ${filters.capability} adapter for ${adapterKey} (connection: ${connection.id})`
            );
            const adapter = await this.factoryResolver.createCapabilityAdapter<T>(
              adapterKey,
              connection,
              filters.capability,
              this.identifierMapping,
              this.credentialsResolver
            );
            results.push({
              connectionId: connection.id,
              connection,
              adapter,
              metadata,
            });
          }
          this.logger.debug(
            `Connection ${connection.id} supports ${filters.capability} (adapter: ${adapterKey})`
          );
        } else if (!adapterSupports) {
          this.logger.debug(
            `Connection ${connection.id} does not support ${filters.capability} (adapter: ${adapterKey}, supported: ${metadata.supportedCapabilities.join(', ')})`
          );
        } else {
          this.logger.debug(
            `Connection ${connection.id} has ${filters.capability} disabled (adapter supports it; enabled: ${connection.enabledCapabilities.join(', ') || '<none>'})`
          );
        }
      } catch (error) {
        // Log and skip connections with invalid adapter keys
        if (error instanceof AdapterNotFoundException) {
          this.logger.warn(`Skipping connection ${connection.id}: ${error.message}`);
          continue;
        }
        // Re-throw unexpected errors
        throw error;
      }
    }

    this.logger.log(
      `Found ${results.length} adapter(s) supporting ${filters.capability}${filters.platformType ? ` for platform ${filters.platformType}` : ''}`
    );

    return results;
  }

  /**
   * Build a `listCapabilityAdapters` result entry whose `adapter` is constructed
   * LAZILY (#1206). The connection has already passed the same capability
   * narrowing as the eager path, so `connectionId`/`connection`/`metadata` are
   * eagerly present and identical. `adapter` is a non-enumerable, MEMOIZED getter
   * that calls `createCapabilityAdapter` only on first access and caches the
   * result; subsequent reads return the same construction Promise. Callers that
   * read only `.connection` never construct anything. (Construction is async, so
   * the getter yields the in-flight `Promise<T>`; the field is typed `T` to keep
   * the result shape identical to the eager path. `OrderSyncService` and
   * `ReturnCustodyService` await it; a construction failure, including
   * `AdapterNotFoundException`, reaches them and not the listing.)
   */
  private buildLazyCapabilityEntry<T>(
    connection: Connection,
    metadata: AdapterMetadata,
    adapterKey: string,
    capability: string
  ): { connectionId: string; connection: Connection; adapter: T; metadata: AdapterMetadata } {
    let cached: Promise<T> | undefined;
    const construct = (): Promise<T> => {
      if (cached === undefined) {
        this.logger.debug(
          `Lazily creating ${capability} adapter for ${adapterKey} (connection: ${connection.id})`
        );
        cached = this.factoryResolver.createCapabilityAdapter<T>(
          adapterKey,
          connection,
          capability,
          this.identifierMapping,
          this.credentialsResolver
        );
      }
      return cached;
    };

    const entry = {
      connectionId: connection.id,
      connection,
      metadata,
    };
    Object.defineProperty(entry, 'adapter', {
      enumerable: true,
      configurable: true,
      get: () => construct() as unknown as T,
    });
    return entry as {
      connectionId: string;
      connection: Connection;
      adapter: T;
      metadata: AdapterMetadata;
    };
  }
}
