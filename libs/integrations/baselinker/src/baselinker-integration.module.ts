/**
 * Base (BaseLinker) Integration Module
 *
 * Host wiring for the Base plugin through the SDK's `createNestAdapterModule`. The
 * one Nest provider of its own is the catalogue reader the API's pickers use; it
 * needs `ConnectionPort`, which the `HostServices` bag does not carry.
 *
 * Listed in `apps/api/src/plugins.ts` and `apps/worker/src/plugins.ts`.
 *
 * @module libs/integrations/baselinker/src
 */
import type { DynamicModule } from '@nestjs/common';
import { CONNECTION_PORT_TOKEN, type ConnectionPort } from '@openlinker/core/identifier-mapping';
import { CREDENTIALS_RESOLVER_TOKEN, type CredentialsResolverPort } from '@openlinker/core/integrations';
import { createNestAdapterModule, HTTP_TRANSPORT_FACTORY_TOKEN } from '@openlinker/plugin-sdk';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { createBaselinkerPlugin } from './baselinker-plugin';
import { BASELINKER_CATALOGUE_READER_TOKEN } from './baselinker.tokens';
import { BaselinkerCatalogueReader } from './infrastructure/readers/baselinker-catalogue.reader';

export const BaselinkerIntegrationModule: DynamicModule = createNestAdapterModule({
  plugin: createBaselinkerPlugin(),
  providers: [
    {
      provide: BASELINKER_CATALOGUE_READER_TOKEN,
      inject: [CONNECTION_PORT_TOKEN, CREDENTIALS_RESOLVER_TOKEN, HTTP_TRANSPORT_FACTORY_TOKEN],
      useFactory: (
        connectionPort: ConnectionPort,
        credentialsResolver: CredentialsResolverPort,
        http: HttpTransportFactoryPort,
      ): BaselinkerCatalogueReader =>
        new BaselinkerCatalogueReader(connectionPort, credentialsResolver, http),
    },
  ],
  exports: [BASELINKER_CATALOGUE_READER_TOKEN],
});
