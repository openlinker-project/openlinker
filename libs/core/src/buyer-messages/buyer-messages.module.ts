/**
 * Buyer Messages Module (#3608)
 *
 * `OrdersModule` is imported for `IOrderRecordService` (order lookup and the
 * denormalised unread count). `orders` must never import this module back: the
 * capability file in `orders` imports this context's TYPES only, which erase.
 *
 * @module libs/core/src/buyer-messages
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { IntegrationsModule } from '@openlinker/core/integrations';
import { OrdersModule } from '@openlinker/core/orders';
import { SyncModule } from '@openlinker/core/sync';

import { BuyerMessagesService } from './application/services/buyer-messages.service';
import {
  BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN,
  BUYER_MESSAGES_SERVICE_TOKEN,
} from './buyer-messages.tokens';
import { BuyerMessageThreadOrmEntity } from './infrastructure/persistence/entities/buyer-message-thread.orm-entity';
import { BuyerMessageThreadRepository } from './infrastructure/persistence/repositories/buyer-message-thread.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([BuyerMessageThreadOrmEntity]),
    IdentifierMappingModule,
    IntegrationsModule,
    OrdersModule,
    SyncModule,
  ],
  providers: [
    BuyerMessageThreadRepository,
    { provide: BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN, useExisting: BuyerMessageThreadRepository },
    BuyerMessagesService,
    { provide: BUYER_MESSAGES_SERVICE_TOKEN, useExisting: BuyerMessagesService },
  ],
  exports: [BUYER_MESSAGES_SERVICE_TOKEN],
})
export class BuyerMessagesModule {}
