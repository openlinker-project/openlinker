/**
 * wFirma Integration Module
 *
 * Host wiring through the SDK helper; the plugin needs no Nest providers of its
 * own. Listed in `apps/api/src/plugins.ts` and `apps/worker/src/plugins.ts`.
 *
 * @module libs/integrations/wfirma/src
 */
import type { DynamicModule } from '@nestjs/common';
import { createNestAdapterModule } from '@openlinker/plugin-sdk';
import { createWfirmaPlugin } from './wfirma-plugin';

export const WfirmaIntegrationModule: DynamicModule = createNestAdapterModule({
  plugin: createWfirmaPlugin(),
});
