/**
 * Furgonetka Client Builder
 *
 * Turns a connection into a ready HTTP client: parses the config, reads the
 * stored credentials, and wires the token provider (with the lock and the
 * credentials writer from the runtime) under the connection-bound transport.
 * Shared by the capability adapters and the connection tester so the two
 * cannot build a client differently.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/http
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { SyncLockPort } from '@openlinker/core/sync';
import type { FetchLike } from '@openlinker/shared/http';

import { FURGONETKA_BASE_URLS } from '../../furgonetka.constants';
import { FurgonetkaConfigException } from '../../domain/exceptions/furgonetka-config.exception';
import { parseFurgonetkaConfig } from '../../domain/policies/furgonetka-config.policy';
import { findFurgonetkaCredentialIssues } from '../../domain/policies/furgonetka-credentials.policy';
import type { FurgonetkaCredentialsWriterPort } from '../../domain/ports/furgonetka-credentials-writer.port';
import type { FurgonetkaConnectionConfig } from '../../domain/types/furgonetka-config.types';
import type { FurgonetkaCredentials } from '../../domain/types/furgonetka-credentials.types';
import { FurgonetkaAccessTokenProvider } from './furgonetka-access-token.provider';
import { FurgonetkaHttpClient } from './furgonetka-http-client';

/** The Nest-provided pieces a token refresh needs, owned by the plugin instance. */
export interface FurgonetkaClientRuntime {
  readonly credentialsWriter?: FurgonetkaCredentialsWriterPort;
  readonly lock?: SyncLockPort;
}

export interface BuiltFurgonetkaClient {
  readonly config: FurgonetkaConnectionConfig;
  readonly client: FurgonetkaHttpClient;
}

export async function buildFurgonetkaClient(
  connection: Connection,
  credentialsResolver: CredentialsResolverPort,
  fetchImpl: FetchLike,
  runtime: FurgonetkaClientRuntime,
): Promise<BuiltFurgonetkaClient> {
  const parsed = parseFurgonetkaConfig(connection.config);
  if (!parsed.ok) {
    throw new FurgonetkaConfigException(
      `invalid Furgonetka config: ${parsed.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`,
      connection.id,
    );
  }
  const credentialsRef = connection.credentialsRef;
  if (!credentialsRef) {
    throw new FurgonetkaConfigException('the connection has no stored credentials', connection.id);
  }
  const read = async (): Promise<FurgonetkaCredentials> => {
    const raw = await credentialsResolver.get<Record<string, unknown>>(credentialsRef);
    const issues = findFurgonetkaCredentialIssues(raw);
    if (issues.length > 0) {
      throw new FurgonetkaConfigException(
        `stored Furgonetka credentials lack ${issues.join(', ')} - authorize the connection again`,
        connection.id,
      );
    }
    return raw as unknown as FurgonetkaCredentials;
  };

  const baseUrl = FURGONETKA_BASE_URLS[parsed.config.environment];
  const tokens = new FurgonetkaAccessTokenProvider(baseUrl, connection.id, await read(), {
    credentialsRef,
    reload: read,
    writer: runtime.credentialsWriter,
    lock: runtime.lock,
  });
  return {
    config: parsed.config,
    client: new FurgonetkaHttpClient(baseUrl, tokens, fetchImpl, parsed.config.companyId ?? null, connection.id),
  };
}
