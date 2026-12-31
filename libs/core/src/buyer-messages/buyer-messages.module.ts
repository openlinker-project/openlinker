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
import { MailerModule, MailerTransportModule } from '@openlinker/core/mailer';
import { OrdersModule } from '@openlinker/core/orders';
import { SyncModule } from '@openlinker/core/sync';

import { BuyerMessagesService } from './application/services/buyer-messages.service';
import { OrderEmailService } from './application/services/order-email.service';
import {
  BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN,
  BUYER_MESSAGES_SERVICE_TOKEN,
  ORDER_EMAIL_REPOSITORY_TOKEN,
  ORDER_EMAIL_SERVICE_TOKEN,
} from './buyer-messages.tokens';
import { BuyerMessageThreadOrmEntity } from './infrastructure/persistence/entities/buyer-message-thread.orm-entity';
import { BuyerOrderEmailOrmEntity } from './infrastructure/persistence/entities/buyer-order-email.orm-entity';
import { BuyerMessageThreadRepository } from './infrastructure/persistence/repositories/buyer-message-thread.repository';
import { OrderEmailRepository } from './infrastructure/persistence/repositories/order-email.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([BuyerMessageThreadOrmEntity, BuyerOrderEmailOrmEntity]),
    IdentifierMappingModule,
    IntegrationsModule,
    MailerModule,
    MailerTransportModule,
    OrdersModule,
    SyncModule,
  ],
  providers: [
    BuyerMessageThreadRepository,
    { provide: BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN, useExisting: BuyerMessageThreadRepository },
    OrderEmailRepository,
    { provide: ORDER_EMAIL_REPOSITORY_TOKEN, useExisting: OrderEmailRepository },
    OrderEmailService,
    { provide: ORDER_EMAIL_SERVICE_TOKEN, useExisting: OrderEmailService },
    BuyerMessagesService,
    { provide: BUYER_MESSAGES_SERVICE_TOKEN, useExisting: BuyerMessagesService },
  ],
  exports: [BUYER_MESSAGES_SERVICE_TOKEN],
})
export class BuyerMessagesModule {}
