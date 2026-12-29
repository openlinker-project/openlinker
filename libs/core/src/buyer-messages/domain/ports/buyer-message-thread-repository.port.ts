/**
 * Buyer Message Thread Repository Port (#3608)
 *
 * @module libs/core/src/buyer-messages/domain/ports
 */
import type {
  BuyerThreadPage,
  BuyerInboxQuery,
  BuyerThreadRecord,
  BuyerThreadRecordInput,
} from '../types/buyer-message.types';

export interface BuyerMessageThreadRepositoryPort {
  /**
   * Update-or-create on `(connectionId, externalThreadId)`. `unread` follows
   * the channel only when the last message is newer than the operator's last
   * read in OpenLinker, so re-ingest never un-reads a thread opened here.
   */
  upsertFromSource(input: BuyerThreadRecordInput): Promise<BuyerThreadRecord>;
  findById(id: string): Promise<BuyerThreadRecord | null>;
  findByOrder(internalOrderId: string): Promise<BuyerThreadRecord[]>;
  findInbox(query: BuyerInboxQuery): Promise<BuyerThreadPage>;
  markRead(id: string, userId: string | null, at: Date): Promise<void>;
  /** The seller just replied: the thread is read and no longer awaiting an answer. */
  recordSellerReply(id: string, at: Date): Promise<void>;
  countUnreadForOrder(internalOrderId: string): Promise<number>;
  /**
   * The channel order ids of a connection's threads stored before their order
   * was imported (`internalOrderId` NULL), with a message since `since`, in id
   * order from after `after` (`''` starts from the first one).
   */
  findOrphanOrderIds(connectionId: string, since: Date, limit: number, after: string): Promise<string[]>;
  /** Link every orphan thread of this channel order to the order; returns how many were linked. */
  linkOrder(connectionId: string, externalOrderId: string, internalOrderId: string): Promise<number>;
}
