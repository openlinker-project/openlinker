/**
 * Buyer messages feature (#3609) - public surface.
 *
 * @module apps/web/src/features/buyer-messages
 */
export { BuyerContactCard, BuyerThreadCard, CheckedLine } from './components/buyer-contact-card';
export { OrderBuyerMessageHint } from './components/order-buyer-message-hint';
export { useBuyerInboxQuery } from './hooks/use-buyer-inbox-query';
export { useOpenBuyerThreadQuery } from './hooks/use-open-buyer-thread-query';
export type {
  BuyerContactCapabilities,
  BuyerInboxFilter,
  BuyerThread,
} from './api/buyer-messages.types';
export { useOrderBuyerContactQuery } from './hooks/use-order-buyer-contact-query';
export { useReplyToBuyerMutation } from './hooks/use-buyer-message-mutations';
