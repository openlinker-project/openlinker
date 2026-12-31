/**
 * InPost Von Halsky Integration Module
 *
 * Host wiring through the SDK's `createNestAdapterModule`. Listed in
 * `apps/api/src/plugins.ts` and `apps/worker/src/plugins.ts`.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
import type { DynamicModule } from '@nestjs/common';
import { createNestAdapterModule } from '@openlinker/plugin-sdk';

import { createVonHalskyPlugin } from './vonhalsky-plugin';

export const VonHalskyIntegrationModule: DynamicModule = createNestAdapterModule({
  plugin: createVonHalskyPlugin(),
});
