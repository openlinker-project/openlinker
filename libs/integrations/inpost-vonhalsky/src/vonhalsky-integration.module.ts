/**
 * InPost Von Halsky Integration Module
 *
 * Host wiring through the SDK's `createNestAdapterModule`, plus the table that
 * the plugin owns. Listed in `apps/api/src/plugins.ts` and
 * `apps/worker/src/plugins.ts`.
 *
 * The plugin descriptor is created with the module definition, before Nest
 * builds any provider, so it takes a getter for the repository. The provider
 * below fills it. Nest builds providers before `onModuleInit` registers the
 * plugin, so no adapter can ask for it too early.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
import type { DynamicModule } from '@nestjs/common';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { createNestAdapterModule } from '@openlinker/plugin-sdk';
import type { Repository } from 'typeorm';

import type { VonHalskyStockWriteRepositoryPort } from './domain/ports/vonhalsky-stock-write-repository.port';
import { VonHalskyStockWriteOrmEntity } from './infrastructure/persistence/entities/vonhalsky-stock-write.orm-entity';
import { VonHalskyStockWriteRepository } from './infrastructure/persistence/repositories/vonhalsky-stock-write.repository';
import { createVonHalskyPlugin } from './vonhalsky-plugin';

const STOCK_WRITE_REPOSITORY_TOKEN = Symbol('VonHalskyStockWriteRepositoryPort');

function buildVonHalskyIntegrationModule(): DynamicModule {
  let stockWrites: VonHalskyStockWriteRepositoryPort | undefined;

  return createNestAdapterModule({
    plugin: createVonHalskyPlugin({ stockWrites: () => stockWrites }),
    imports: [TypeOrmModule.forFeature([VonHalskyStockWriteOrmEntity])],
    providers: [
      {
        provide: STOCK_WRITE_REPOSITORY_TOKEN,
        useFactory: (
          repository: Repository<VonHalskyStockWriteOrmEntity>,
        ): VonHalskyStockWriteRepositoryPort => {
          stockWrites = new VonHalskyStockWriteRepository(repository);
          return stockWrites;
        },
        inject: [getRepositoryToken(VonHalskyStockWriteOrmEntity)],
      },
    ],
  });
}

export const VonHalskyIntegrationModule: DynamicModule = buildVonHalskyIntegrationModule();
