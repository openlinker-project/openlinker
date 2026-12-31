/**
 * Order Email Service interface (#4735)
 *
 * @module libs/core/src/buyer-messages/application/interfaces
 */
import type { OrderRecord } from '@openlinker/core/orders';

import type {
  OrderEmailContact,
  OrderEmailRecord,
  SendOrderEmailInput,
} from '../../domain/types/order-email.types';

export interface IOrderEmailService {
  /** Whether the seller can email the buyer of this order now, and what was already sent. */
  describe(order: OrderRecord): Promise<OrderEmailContact>;
  /**
   * Email the buyer from the default mailbox of the order's connection. The
   * recipient is always the order's own address. The same `requestId` never
   * sends twice: a repeat of a sent one returns it. Every other ending throws
   * `BuyerMessageRefusedError`.
   */
  send(order: OrderRecord, input: SendOrderEmailInput, userId: string): Promise<OrderEmailRecord>;
}
