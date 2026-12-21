/**
 * Mirakl Integration Module Builder
 *
 * Builds the NestJS host module for one Mirakl operator: the plugin, plus the
 * persistence the plugin owns, `mirakl_offer_writes` (#4277) and the refund
 * state (`mirakl_refund_attempts`, `mirakl_sent_line_refunds`, #4284), and the
 * host lock the stock master writes under (#4284).
 *
 * The plugin descriptor is created when the module is defined, before DI runs,
 * so it cannot take the repositories as constructor arguments. It gets getters
 * instead, and the providers below fill them while Nest instantiates the module's
 * providers, which happens before `onModuleInit` registers the plugin and long
 * before any adapter is built.
 *
 * @module libs/integrations/mirakl/src
 */
import type { DynamicModule } from '@nestjs/common';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { SYNC_LOCK_TOKEN, type SyncLockPort } from '@openlinker/core/sync';
import { createNestAdapterModule } from '@openlinker/plugin-sdk';
import type { Repository } from 'typeorm';
import type { MiraklOfferWriteRepositoryPort } from './domain/ports/mirakl-offer-write-repository.port';
import type { MiraklRefundStorePort } from './domain/ports/mirakl-refund-store.port';
import type { MiraklOperatorProfile } from './domain/types/mirakl-operator-profile.types';
import { MiraklOfferWriteOrmEntity } from './infrastructure/persistence/entities/mirakl-offer-write.orm-entity';
import { MiraklRefundAttemptOrmEntity } from './infrastructure/persistence/entities/mirakl-refund-attempt.orm-entity';
import { MiraklSentLineRefundOrmEntity } from './infrastructure/persistence/entities/mirakl-sent-line-refund.orm-entity';
import { MiraklOfferWriteRepository } from './infrastructure/persistence/repositories/mirakl-offer-write.repository';
import { MiraklRefundStoreRepository } from './infrastructure/persistence/repositories/mirakl-refund-store.repository';
import { createMiraklPlugin } from './mirakl-plugin';

export function createMiraklIntegrationModule(profile: MiraklOperatorProfile): DynamicModule {
  let offerWrites: MiraklOfferWriteRepositoryPort | undefined;
  let lock: SyncLockPort | undefined;
  let refundStore: MiraklRefundStorePort | undefined;
  const refundStoreToken = Symbol(`MiraklRefundStore:${profile.adapterKey}`);
  const offerWritesToken = Symbol(`MiraklOfferWriteRepository:${profile.adapterKey}`);
  const lockToken = Symbol(`MiraklStockLock:${profile.adapterKey}`);

  return createNestAdapterModule({
    plugin: createMiraklPlugin(profile, {
      offerWrites: () => offerWrites,
      lock: () => lock,
      refundStore: () => refundStore,
    }),
    imports: [
      TypeOrmModule.forFeature([
        MiraklOfferWriteOrmEntity,
        MiraklRefundAttemptOrmEntity,
        MiraklSentLineRefundOrmEntity,
      ]),
    ],
    providers: [
      {
        provide: offerWritesToken,
        useFactory: (
          repository: Repository<MiraklOfferWriteOrmEntity>
        ): MiraklOfferWriteRepositoryPort => {
          offerWrites = new MiraklOfferWriteRepository(repository);
          return offerWrites;
        },
        inject: [getRepositoryToken(MiraklOfferWriteOrmEntity)],
      },
      {
        provide: refundStoreToken,
        useFactory: (
          attempts: Repository<MiraklRefundAttemptOrmEntity>,
          sentLineRefunds: Repository<MiraklSentLineRefundOrmEntity>
        ): MiraklRefundStorePort => {
          refundStore = new MiraklRefundStoreRepository(attempts, sentLineRefunds);
          return refundStore;
        },
        inject: [
          getRepositoryToken(MiraklRefundAttemptOrmEntity),
          getRepositoryToken(MiraklSentLineRefundOrmEntity),
        ],
      },
      {
        // The stock master's per-offer lock (#4284), filled the same way.
        provide: lockToken,
        useFactory: (syncLock: SyncLockPort): SyncLockPort => {
          lock = syncLock;
          return syncLock;
        },
        inject: [SYNC_LOCK_TOKEN],
      },
    ],
  });
}
