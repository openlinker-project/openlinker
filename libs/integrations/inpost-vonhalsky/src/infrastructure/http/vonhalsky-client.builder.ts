/**
 * InPost Von Halsky Client Builder
 *
 * Turns a connection into its config and a ready client. The connection tester
 * and the capability adapters share it, so they cannot build one differently.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';

import { VonHalskyConfigException } from '../../domain/exceptions/vonhalsky-config.exception';
import { parseVonHalskyConfig } from '../../domain/policies/vonhalsky-config.policy';
import {
  findVonHalskyCredentialIssues,
  readVonHalskyCredentials,
} from '../../domain/policies/vonhalsky-credentials.policy';
import type { VonHalskyConnectionConfig } from '../../domain/types/vonhalsky-config.types';
import { VONHALSKY_ENDPOINTS } from '../../vonhalsky.constants';
import {
  VonHalskyAccessTokenProvider,
  type VonHalskyTokenStore,
} from './vonhalsky-access-token.provider';
import { VonHalskyHttpClient } from './vonhalsky-http-client';
import type { IVonHalskyHttpClient } from './vonhalsky-http-client.interface';

export interface BuiltVonHalskyClient {
  readonly config: VonHalskyConnectionConfig;
  readonly client: IVonHalskyHttpClient;
}

export interface BuildVonHalskyClientOptions {
  /** Empty turns repeated reads off, for a caller an operator waits on. */
  readonly readRetryDelaysMs?: readonly number[];
}

export async function buildVonHalskyClient(
  connection: Connection,
  credentialsResolver: CredentialsResolverPort,
  fetchImpl: FetchLike,
  tokenStore: VonHalskyTokenStore,
  options: BuildVonHalskyClientOptions = {},
): Promise<BuiltVonHalskyClient> {
  const parsed = parseVonHalskyConfig(connection.config);
  if (!parsed.ok) {
    throw new VonHalskyConfigException(
      `Invalid InPost Von Halsky config: ${parsed.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`,
    );
  }
  if (!connection.credentialsRef) {
    throw new VonHalskyConfigException('The InPost Von Halsky connection has no saved credentials');
  }
  const stored = await credentialsResolver.get<Record<string, unknown>>(connection.credentialsRef);
  const missing = findVonHalskyCredentialIssues(stored);
  if (missing.length > 0) {
    throw new VonHalskyConfigException(
      `The saved InPost Von Halsky credentials lack: ${missing.join(', ')}`,
    );
  }

  const { config } = parsed;
  const tokens = new VonHalskyAccessTokenProvider(
    config.environment,
    readVonHalskyCredentials(stored),
    fetchImpl,
    tokenStore,
  );
  const client = new VonHalskyHttpClient(
    {
      connectionId: connection.id,
      apiBaseUrl: VONHALSKY_ENDPOINTS[config.environment].apiBaseUrl,
      organizationId: config.organizationId,
      readRetryDelaysMs: options.readRetryDelaysMs,
    },
    tokens,
    fetchImpl,
  );
  return { config, client };
}
