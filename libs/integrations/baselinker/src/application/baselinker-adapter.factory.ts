/**
 * Base Adapter Factory
 *
 * Turns a connection into a working `ProductMaster` or `InventoryMaster` adapter:
 * validates the config, resolves the token and builds one client with its readers.
 * Called per resolution, so no token outlives a call.
 *
 * @module libs/integrations/baselinker/src/application
 */
import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { CachePort } from '@openlinker/shared';
import type { FetchLike } from '@openlinker/shared/http';

import { BaselinkerConfigException } from '../domain/exceptions/baselinker-config.exception';
import { parseBaselinkerConfig } from '../domain/policies/baselinker-config.policy';
import type { BaselinkerResolvedConfig } from '../domain/types/baselinker-config.types';
import type { BaselinkerCredentials } from '../domain/types/baselinker-credentials.types';
import { BaselinkerInventoryMasterAdapter } from '../infrastructure/adapters/inventory-master/baselinker-inventory-master.adapter';
import { BaselinkerProductMasterAdapter } from '../infrastructure/adapters/product-master/baselinker-product-master.adapter';
import { BaselinkerHttpClient } from '../infrastructure/http/baselinker-http-client';
import { BaselinkerProductReader } from '../infrastructure/readers/baselinker-product.reader';
import { BaselinkerReferenceReader } from '../infrastructure/readers/baselinker-reference.reader';
import { BaselinkerStockReader } from '../infrastructure/readers/baselinker-stock.reader';

export interface BaselinkerAdapterDeps {
  readonly identifierMapping: IdentifierMappingPort;
  readonly credentialsResolver: CredentialsResolverPort;
  readonly fetchImpl: FetchLike;
  readonly cache?: CachePort;
}

export async function createBaselinkerProductMaster(
  connection: Connection,
  deps: BaselinkerAdapterDeps,
): Promise<BaselinkerProductMasterAdapter> {
  const { config, client } = await openBaselinker(connection, deps);
  const { inventoryId } = config;

  return new BaselinkerProductMasterAdapter(
    client,
    deps.identifierMapping,
    new BaselinkerProductReader(client, inventoryId, connection.id),
    new BaselinkerReferenceReader(
      client,
      inventoryId,
      `baselinker:reference:${connection.id}:${inventoryId}`,
      deps.cache,
    ),
    config,
    connection.id,
  );
}

export async function createBaselinkerInventoryMaster(
  connection: Connection,
  deps: BaselinkerAdapterDeps,
): Promise<BaselinkerInventoryMasterAdapter> {
  const { config, client } = await openBaselinker(connection, deps);
  return new BaselinkerInventoryMasterAdapter(
    deps.identifierMapping,
    new BaselinkerStockReader(
      client,
      config.inventoryId,
      `baselinker:stock:${connection.id}:${config.inventoryId}`,
      deps.cache,
    ),
    config,
    connection.id,
  );
}

async function openBaselinker(
  connection: Connection,
  deps: BaselinkerAdapterDeps,
): Promise<{ config: BaselinkerResolvedConfig; client: BaselinkerHttpClient }> {
  const parsed = parseBaselinkerConfig(connection.config);
  if (!parsed.ok) {
    throw new BaselinkerConfigException(
      connection.id,
      parsed.issues.map(({ path, message }) => `${path} ${message}`).join('; '),
    );
  }
  const token = await resolveBaselinkerToken(connection, deps.credentialsResolver);
  return { config: parsed.config, client: new BaselinkerHttpClient(token, deps.fetchImpl) };
}

export async function resolveBaselinkerToken(
  connection: Connection,
  credentialsResolver: CredentialsResolverPort,
): Promise<string> {
  if (!connection.credentialsRef) {
    throw new BaselinkerConfigException(connection.id, 'no stored credentials');
  }
  const { token } = await credentialsResolver.get<Partial<BaselinkerCredentials>>(
    connection.credentialsRef,
  );
  if (typeof token !== 'string' || token.trim() === '') {
    throw new BaselinkerConfigException(connection.id, 'stored credentials have no API token');
  }
  return token.trim();
}
