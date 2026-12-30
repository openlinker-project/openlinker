/**
 * Buyer Messages — public barrel (#3608, epic #3521)
 *
 * What buyers write, from every channel: the neutral vocabulary channel
 * adapters speak, persisted thread metadata, and the service that reads,
 * lists and answers. A sibling consumes `IBuyerMessagesService` +
 * `BUYER_MESSAGES_SERVICE_TOKEN`, never the repository port.
 *
 * Not re-exported from the aggregating root barrel; reached at
 * `@openlinker/core/buyer-messages`.
 *
 * @module libs/core/src/buyer-messages
 */
export * from './domain/types/buyer-message.types';
export * from './domain/types/order-email.types';
export * from './domain/exceptions/buyer-message-refused.error';
export type { IBuyerMessagesService } from './application/interfaces/buyer-messages.service.interface';
export { BuyerMessagesModule } from './buyer-messages.module';
export * from './buyer-messages.tokens';
