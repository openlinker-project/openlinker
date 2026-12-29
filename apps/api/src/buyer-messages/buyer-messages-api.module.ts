/**
 * Buyer Messages API module (#3608)
 *
 * @module apps/api/src/buyer-messages
 */
import { Module } from '@nestjs/common';
import { BuyerMessagesModule } from '@openlinker/core/buyer-messages';

import { BuyerMessagesController } from './http/buyer-messages.controller';

@Module({
  imports: [BuyerMessagesModule],
  controllers: [BuyerMessagesController],
})
export class BuyerMessagesApiModule {}
