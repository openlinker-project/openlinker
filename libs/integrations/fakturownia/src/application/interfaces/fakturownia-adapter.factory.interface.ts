/**
 * Fakturownia Adapter Factory Interface
 *
 * The one place a connection's credentials become a client and an adapter.
 *
 * @module libs/integrations/fakturownia/src/application/interfaces
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';
import type { LoggerPort } from '@openlinker/shared/logging';
import type { FakturowniaInvoicingAdapter } from '../../infrastructure/adapters/fakturownia-invoicing.adapter';
import type { IFakturowniaHttpClient } from '../../infrastructure/http/fakturownia-http-client.interface';

export interface IFakturowniaAdapterFactory {
  createHttpClient(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<IFakturowniaHttpClient>;

  createInvoicingAdapter(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
    logger: LoggerPort,
    fetchImpl: FetchLike
  ): Promise<FakturowniaInvoicingAdapter>;
}
