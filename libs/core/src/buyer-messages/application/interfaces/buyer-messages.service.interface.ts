/**
 * Buyer Messages Service interface (#3608)
 *
 * @module libs/core/src/buyer-messages/application/interfaces
 */
import type {
  BuyerContactCapabilities,
  BuyerInboxPage,
  BuyerInboxQuery,
  BuyerPollResult,
  BuyerReplyFile,
  BuyerThreadRecord,
  OpenedBuyerThread,
  OrderBuyerContact,
} from '../../domain/types/buyer-message.types';

export interface IBuyerMessagesService {
  /** One bounded sweep of a connection's recently changed threads. Safe to run concurrently with reads. */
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
  orderContact(internalOrderId: string): Promise<OrderBuyerContact>;
  /** Fetch the bodies from the channel and mark the thread read here and, where possible, in the channel. */
  openThread(threadId: string, userId: string | null): Promise<OpenedBuyerThread>;
  reply(
    threadId: string,
    input: { text: string; files: BuyerReplyFile[] },
    userId: string
  ): Promise<BuyerThreadRecord>;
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
}
