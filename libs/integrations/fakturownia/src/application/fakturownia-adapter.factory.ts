/**
 * Fakturownia Adapter Factory
 *
 * Resolves a connection's token and account host, and builds the HTTP client
 * and the invoicing adapter on it. The connection tester uses the same client,
 * so a passing test proves the client that issues.
 *
 * @module libs/integrations/fakturownia/src/application
 * @implements {IFakturowniaAdapterFactory}
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';
import type { LoggerPort } from '@openlinker/shared/logging';
import { FakturowniaRefusedError } from '../domain/exceptions/fakturownia-refused.error';
import { parseFakturowniaSubdomain } from '../domain/policies/fakturownia-subdomain.policy';
import type {
  FakturowniaConnectionConfig,
  FakturowniaCredentials,
} from '../domain/types/fakturownia-connection.types';
import { FakturowniaInvoicingAdapter } from '../infrastructure/adapters/fakturownia-invoicing.adapter';
import { FakturowniaHttpClient } from '../infrastructure/http/fakturownia-http-client';
import type { IFakturowniaHttpClient } from '../infrastructure/http/fakturownia-http-client.interface';
import type { IFakturowniaAdapterFactory } from './interfaces/fakturownia-adapter.factory.interface';

function readConfig(connection: Connection): FakturowniaConnectionConfig {
  return (connection.config ?? {}) as FakturowniaConnectionConfig;
}

export class FakturowniaAdapterFactory implements IFakturowniaAdapterFactory {
  async createHttpClient(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<IFakturowniaHttpClient> {
    const subdomain = parseFakturowniaSubdomain(readConfig(connection).subdomain);
    if (subdomain === null) {
      throw new FakturowniaRefusedError(
        'The Fakturownia account subdomain is missing or invalid. Set it on the connection.',
        'connection-setup'
      );
    }
    const credentials = connection.credentialsRef
      ? await credentialsResolver.get<FakturowniaCredentials>(connection.credentialsRef)
      : null;
    const apiToken = credentials?.apiToken?.trim();
    if (!apiToken) {
      throw new FakturowniaRefusedError(
        'The Fakturownia connection has no API token. Add it on the connection.',
        'connection-setup'
      );
    }
    return new FakturowniaHttpClient({ subdomain, apiToken }, logger, fetchImpl);
  }

  async createInvoicingAdapter(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<FakturowniaInvoicingAdapter> {
    const http = await this.createHttpClient(connection, credentialsResolver, logger, fetchImpl);
    return new FakturowniaInvoicingAdapter(connection.id, http, logger, readConfig(connection));
  }
}
