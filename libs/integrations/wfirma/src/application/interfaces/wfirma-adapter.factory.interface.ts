/**
 * wFirma Adapter Factory Interface
 *
 * The one place a connection's credentials become a client and an adapter.
 *
 * @module libs/integrations/wfirma/src/application/interfaces
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';
import type { LoggerPort } from '@openlinker/shared/logging';
import type { WfirmaInvoicingAdapter } from '../../infrastructure/adapters/wfirma-invoicing.adapter';
import type { IWfirmaHttpClient } from '../../infrastructure/http/wfirma-http-client.interface';

export interface IWfirmaAdapterFactory {
  createHttpClient(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<IWfirmaHttpClient>;

  createInvoicingAdapter(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<WfirmaInvoicingAdapter>;
}
