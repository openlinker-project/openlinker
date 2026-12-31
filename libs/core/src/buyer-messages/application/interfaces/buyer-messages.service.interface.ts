/**
 * Buyer Messages Service interface (#3608)
 *
 * @module libs/core/src/buyer-messages/application/interfaces
 */
import type {
  BuyerReplyOutcome,
  BuyerContactCapabilities,
  BuyerInboxPage,
  BuyerInboxQuery,
  BuyerPollResult,
  BuyerReplyFile,
  OpenedBuyerThread,
  OrderBuyerContact,
} from '../../domain/types/buyer-message.types';
import type { OrderEmailRecord, SendOrderEmailInput } from '../../domain/types/order-email.types';

export interface IBuyerMessagesService {
  /**
   * One bounded slice of a connection's sweep of recently changed threads. A
   * sweep longer than one poll is resumed from its saved cursor by the next.
   * Safe to run concurrently with reads.
   */
  pollConnection(
    connectionId: string,
    options?: { maxPages?: number; pageLimit?: number }
  ): Promise<BuyerPollResult>;
  /** Queue a poll now ("Sprawdź teraz"). */
  requestCheck(connectionId: string): Promise<void>;
  inbox(query: BuyerInboxQuery): Promise<BuyerInboxPage>;
  capabilitiesFor(connectionId: string): Promise<BuyerContactCapabilities>;
  /** Capabilities of every active order-source connection, for the inbox channel filter. */
  allCapabilities(): Promise<BuyerContactCapabilities[]>;
  /** Throws `BuyerMessageOrderNotFoundError` for an unknown order. */
  orderContact(internalOrderId: string): Promise<OrderBuyerContact>;
  /** Fetch the bodies from the channel. Changes nothing: reading is `markThreadRead`. */
  getThread(threadId: string): Promise<OpenedBuyerThread>;
  /** Mark the thread read here and, where possible, in the channel; refreshes the order's unread count. */
  markThreadRead(threadId: string, userId: string | null): Promise<void>;
  reply(
    threadId: string,
    input: { text: string; files: BuyerReplyFile[] },
    userId: string
  ): Promise<BuyerReplyOutcome>;
  sendOrderMessageType(
    internalOrderId: string,
    input: {
      typeId: string;
      text: string | null;
      files: BuyerReplyFile[];
      coverage: { startDate: string; endDate: string } | null;
    }
  ): Promise<void>;
  writeOrderCustomerNote(internalOrderId: string, text: string): Promise<void>;
  /** Email the buyer, where the channel forwards mail sent to the order's address. */
  sendOrderEmail(
    internalOrderId: string,
    input: SendOrderEmailInput,
    userId: string
  ): Promise<OrderEmailRecord>;
}
