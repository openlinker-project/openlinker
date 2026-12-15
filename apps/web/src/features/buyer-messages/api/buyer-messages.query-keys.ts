/**
 * Buyer messages query keys (#3609)
 *
 * @module apps/web/src/features/buyer-messages/api
 */
import type { BuyerInboxParams } from './buyer-messages.types';

export const buyerMessagesQueryKeys = {
  all: ['buyer-messages'] as const,
  inbox: (params: BuyerInboxParams) => ['buyer-messages', 'inbox', params] as const,
  orderContact: (internalOrderId: string) => ['buyer-messages', 'order', internalOrderId] as const,
  thread: (threadId: string) => ['buyer-messages', 'thread', threadId] as const,
};
