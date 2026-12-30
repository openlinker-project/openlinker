/**
 * Buyer Messages API module (#3608)
 *
 * @module apps/api/src/buyer-messages
 */
import { Module } from '@nestjs/common';
import { BuyerMessagesModule } from '@openlinker/core/buyer-messages';

import { UsersApiModule } from '../users/users.module';
import { BuyerMessagesController } from './http/buyer-messages.controller';

@Module({
  imports: [BuyerMessagesModule, UsersApiModule],
  controllers: [BuyerMessagesController],
})
export class BuyerMessagesApiModule {}
