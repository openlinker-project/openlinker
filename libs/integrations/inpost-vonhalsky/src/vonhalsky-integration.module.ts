/**
 * InPost Von Halsky Integration Module
 *
 * Host wiring through the SDK's `createNestAdapterModule`, plus the tables that
 * the plugin owns (stock writes and price writes). Listed in `apps/api/src/plugins.ts` and
 * `apps/worker/src/plugins.ts`.
 *
 * The plugin descriptor is created with the module definition, before Nest
 * builds any provider, so it takes a getter for each repository. The providers
 * below fill them. Nest builds providers before `onModuleInit` registers the
 * plugin, so no adapter can ask for it too early.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
import type { DynamicModule } from '@nestjs/common';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { createNestAdapterModule } from '@openlinker/plugin-sdk';
import type { Repository } from 'typeorm';

import type { VonHalskyPriceWriteRepositoryPort } from './domain/ports/vonhalsky-price-write-repository.port';
import type { VonHalskyStockWriteRepositoryPort } from './domain/ports/vonhalsky-stock-write-repository.port';
import { VonHalskyPriceWriteOrmEntity } from './infrastructure/persistence/entities/vonhalsky-price-write.orm-entity';
import { VonHalskyStockWriteOrmEntity } from './infrastructure/persistence/entities/vonhalsky-stock-write.orm-entity';
import { VonHalskyPriceWriteRepository } from './infrastructure/persistence/repositories/vonhalsky-price-write.repository';
import { VonHalskyStockWriteRepository } from './infrastructure/persistence/repositories/vonhalsky-stock-write.repository';
import { createVonHalskyPlugin } from './vonhalsky-plugin';

const STOCK_WRITE_REPOSITORY_TOKEN = Symbol('VonHalskyStockWriteRepositoryPort');
const PRICE_WRITE_REPOSITORY_TOKEN = Symbol('VonHalskyPriceWriteRepositoryPort');

function buildVonHalskyIntegrationModule(): DynamicModule {
  let stockWrites: VonHalskyStockWriteRepositoryPort | undefined;
  let priceWrites: VonHalskyPriceWriteRepositoryPort | undefined;

  return createNestAdapterModule({
    plugin: createVonHalskyPlugin({
      stockWrites: () => stockWrites,
      priceWrites: () => priceWrites,
    }),
    imports: [TypeOrmModule.forFeature([VonHalskyStockWriteOrmEntity, VonHalskyPriceWriteOrmEntity])],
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
      {
        provide: PRICE_WRITE_REPOSITORY_TOKEN,
        useFactory: (
          repository: Repository<VonHalskyPriceWriteOrmEntity>,
        ): VonHalskyPriceWriteRepositoryPort => {
          priceWrites = new VonHalskyPriceWriteRepository(repository);
          return priceWrites;
        },
        inject: [getRepositoryToken(VonHalskyPriceWriteOrmEntity)],
      },
    ],
  });
}

export const VonHalskyIntegrationModule: DynamicModule = buildVonHalskyIntegrationModule();
