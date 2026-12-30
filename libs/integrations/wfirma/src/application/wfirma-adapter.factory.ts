/**
 * wFirma Adapter Factory
 *
 * Resolves a connection's keys and company, and builds the HTTP client
 * and the invoicing adapter on it. The connection tester uses the same client,
 * so a passing test proves the client that issues.
 *
 * @module libs/integrations/wfirma/src/application
 * @implements {IWfirmaAdapterFactory}
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';
import type { LoggerPort } from '@openlinker/shared/logging';
import { WfirmaRefusedError } from '../domain/exceptions/wfirma-refused.error';
import {
  parseWfirmaCompanyId,
  type WfirmaConnectionConfig,
  type WfirmaCredentials,
} from '../domain/types/wfirma-connection.types';
import { WfirmaInvoicingAdapter } from '../infrastructure/adapters/wfirma-invoicing.adapter';
import { WfirmaHttpClient } from '../infrastructure/http/wfirma-http-client';
import type { IWfirmaHttpClient } from '../infrastructure/http/wfirma-http-client.interface';
import type { IWfirmaAdapterFactory } from './interfaces/wfirma-adapter.factory.interface';

function readConfig(connection: Connection): WfirmaConnectionConfig {
  return (connection.config ?? {}) as WfirmaConnectionConfig;
}

export class WfirmaAdapterFactory implements IWfirmaAdapterFactory {
  async createHttpClient(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<IWfirmaHttpClient> {
    const companyId = parseWfirmaCompanyId(readConfig(connection).companyId);
    if (companyId === null) {
      throw new WfirmaRefusedError(
        'The wFirma company ID is missing or invalid. Set it on the connection.',
        'connection-setup'
      );
    }
    const stored = connection.credentialsRef
      ? await credentialsResolver.get<Partial<WfirmaCredentials>>(connection.credentialsRef)
      : null;
    const credentials: WfirmaCredentials = {
      accessKey: stored?.accessKey?.trim() ?? '',
      secretKey: stored?.secretKey?.trim() ?? '',
      appKey: stored?.appKey?.trim() ?? '',
    };
    if (!credentials.accessKey || !credentials.secretKey || !credentials.appKey) {
      throw new WfirmaRefusedError(
        'The wFirma connection needs three keys: access key, secret key and application key (appKey). Add them on the connection.',
        'connection-setup'
      );
    }
    return new WfirmaHttpClient(credentials, companyId, logger, fetchImpl);
  }

  async createInvoicingAdapter(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<WfirmaInvoicingAdapter> {
    const http = await this.createHttpClient(connection, credentialsResolver, logger, fetchImpl);
    return new WfirmaInvoicingAdapter(connection.id, http, logger, readConfig(connection));
  }
}
