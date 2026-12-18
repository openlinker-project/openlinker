/**
 * DHL Parcel Polska Integration Module
 *
 * Host wiring for the DHL24 WebAPI v2 plugin through the SDK's
 * `createNestAdapterModule`: it builds the `HostServices` bag from DI,
 * registers the manifest + factory, and calls `plugin.register(host)`.
 * Listed in `apps/api/src/plugins.ts` and `apps/worker/src/plugins.ts`.
 *
 * @module libs/integrations/dhl-parcel/src
 */
import type { DynamicModule } from '@nestjs/common';
import { createNestAdapterModule } from '@openlinker/plugin-sdk';
import { createDhlPlugin } from './dhl-plugin';

export const DhlIntegrationModule: DynamicModule = createNestAdapterModule({
  plugin: createDhlPlugin(),
});
