/**
 * Base Adapter Factory
 *
 * Turns a connection into a working `ProductMaster` adapter: validates the config,
 * resolves the token and builds one client with its readers. Called per
 * resolution, so no token outlives a call.
 *
 * @module libs/integrations/baselinker/src/application
 */
import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { CachePort } from '@openlinker/shared';
import type { FetchLike } from '@openlinker/shared/http';

import { BaselinkerConfigException } from '../domain/exceptions/baselinker-config.exception';
import { parseBaselinkerConfig } from '../domain/policies/baselinker-config.policy';
import type { BaselinkerCredentials } from '../domain/types/baselinker-credentials.types';
import { BaselinkerProductMasterAdapter } from '../infrastructure/adapters/product-master/baselinker-product-master.adapter';
import { BaselinkerHttpClient } from '../infrastructure/http/baselinker-http-client';
import { BaselinkerProductReader } from '../infrastructure/readers/baselinker-product.reader';
import { BaselinkerReferenceReader } from '../infrastructure/readers/baselinker-reference.reader';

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
  const parsed = parseBaselinkerConfig(connection.config);
  if (!parsed.ok) {
    throw new BaselinkerConfigException(
      connection.id,
      parsed.issues.map(({ path, message }) => `${path} ${message}`).join('; '),
    );
  }
  const token = await resolveBaselinkerToken(connection, deps.credentialsResolver);
  const client = new BaselinkerHttpClient(token, deps.fetchImpl);
  const { inventoryId } = parsed.config;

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
    parsed.config,
    connection.id,
  );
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
