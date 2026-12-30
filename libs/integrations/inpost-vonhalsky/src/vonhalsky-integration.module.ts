/**
 * InPost Von Halsky Integration Module
 *
 * Host wiring through the SDK's `createNestAdapterModule`, plus the tables that
 * the plugin owns. Listed in `apps/api/src/plugins.ts` and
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

import type { VonHalskyListingAttemptRepositoryPort } from './domain/ports/vonhalsky-listing-attempt-repository.port';
import type { VonHalskyStockWriteRepositoryPort } from './domain/ports/vonhalsky-stock-write-repository.port';
import { VonHalskyListingAttemptOrmEntity } from './infrastructure/persistence/entities/vonhalsky-listing-attempt.orm-entity';
import { VonHalskyStockWriteOrmEntity } from './infrastructure/persistence/entities/vonhalsky-stock-write.orm-entity';
import { VonHalskyListingAttemptRepository } from './infrastructure/persistence/repositories/vonhalsky-listing-attempt.repository';
import { VonHalskyStockWriteRepository } from './infrastructure/persistence/repositories/vonhalsky-stock-write.repository';
import { createVonHalskyPlugin } from './vonhalsky-plugin';

const STOCK_WRITE_REPOSITORY_TOKEN = Symbol('VonHalskyStockWriteRepositoryPort');
const LISTING_ATTEMPT_REPOSITORY_TOKEN = Symbol('VonHalskyListingAttemptRepositoryPort');

function buildVonHalskyIntegrationModule(): DynamicModule {
  let stockWrites: VonHalskyStockWriteRepositoryPort | undefined;
  let listingAttempts: VonHalskyListingAttemptRepositoryPort | undefined;

  return createNestAdapterModule({
    plugin: createVonHalskyPlugin({
      stockWrites: () => stockWrites,
      listingAttempts: () => listingAttempts,
    }),
    imports: [TypeOrmModule.forFeature([VonHalskyStockWriteOrmEntity, VonHalskyListingAttemptOrmEntity])],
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
        provide: LISTING_ATTEMPT_REPOSITORY_TOKEN,
        useFactory: (
          repository: Repository<VonHalskyListingAttemptOrmEntity>,
        ): VonHalskyListingAttemptRepositoryPort => {
          listingAttempts = new VonHalskyListingAttemptRepository(repository);
          return listingAttempts;
        },
        inject: [getRepositoryToken(VonHalskyListingAttemptOrmEntity)],
      },
    ],
  });
}

export const VonHalskyIntegrationModule: DynamicModule = buildVonHalskyIntegrationModule();
