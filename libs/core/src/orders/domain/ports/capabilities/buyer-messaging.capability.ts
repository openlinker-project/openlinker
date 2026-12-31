/**
 * Buyer Messaging Capabilities (#3608)
 *
 * Seven declarations on `OrderSourcePort`, matching ADR-090 and
 * docs/capabilities.md: five sub-capabilities, one per thing a channel can let
 * OpenLinker do with what a buyer writes (read threads, reply, send a message
 * type, write a customer note, read return comments), the panel-name
 * declaration (`BuyerMessagesElsewhere`) for a channel whose messages
 * OpenLinker cannot read, and `OrderEmailReachesBuyer` for a channel without
 * messages whose order email address forwards to the buyer. A channel implements only those its API allows (D25
 * in #3521): Allegro and PrestaShop read and reply, Amazon only sends the
 * message types it offers for an order, WooCommerce and Shoper only take a
 * note the buyer can see on the order, Erli reports return comments. The frontend renders from which
 * guards pass plus the limits each capability DECLARES, so nothing in the UI
 * branches on a platform name.
 *
 * Advertised-without-dispatch, like `ReturnSourceReader`: resolve them only by
 * narrowing the dispatched `OrderSource` adapter with the guards below, never
 * through `getCapabilityAdapter(connectionId, '<name>')`.
 *
 * A reply the channel refuses throws `BuyerMessageRefusedError` with a reason
 * code, plus the channel's own words for `channel-refused`; it is never
 * reported as sent.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */
import type {
  BuyerReplyCommand,
  BuyerReturnComment,
  BuyerReplyLimits,
  BuyerReplyResult,
  BuyerThreadContents,
  BuyerThreadFeedInput,
  BuyerThreadFeedOutput,
  BuyerThreadKind,
  BuyerThreadRef,
  OrderCustomerNotes,
  OrderMessageType,
  OrderMessageTypeCommand,
} from '@openlinker/core/buyer-messages';

/** Reads buyer threads: a paged sweep of threads changed recently, one thread, and marking it read. */
export interface BuyerThreadReader {
  listBuyerThreads(input: BuyerThreadFeedInput): Promise<BuyerThreadFeedOutput>;
  getBuyerThread(ref: BuyerThreadRef): Promise<BuyerThreadContents>;
  /** Marks the thread read in the channel. A channel with no read flag resolves without doing anything. */
  markBuyerThreadRead(ref: BuyerThreadRef): Promise<void>;
}

/** Replies in a buyer thread. */
export interface BuyerMessageSender {
  buyerReplyLimits(kind: BuyerThreadKind): BuyerReplyLimits;
  replyToBuyer(command: BuyerReplyCommand): Promise<BuyerReplyResult>;
}

/** Sends one of the message types the channel offers for an order (no reading). */
export interface OrderMessageTypeSender {
  listOrderMessageTypes(input: { externalOrderId: string }): Promise<OrderMessageType[]>;
  sendOrderMessageType(command: OrderMessageTypeCommand): Promise<void>;
}

/** Reads and writes a note the buyer can see on the order. */
export interface OrderCustomerNoteWriter {
  getOrderCustomerNotes(input: { externalOrderId: string }): Promise<OrderCustomerNotes>;
  writeOrderCustomerNote(input: { externalOrderId: string; text: string }): Promise<void>;
}

/**
 * Where the buyer's messages live when OpenLinker cannot read them, as the
 * channel's own proper noun (`Seller Central`). Optional: copy around it is the
 * frontend's.
 */
export interface BuyerMessagesElsewhere {
  readonly buyerMessagesPanelName: string;
}

/**
 * The email address on this channel's orders reaches the buyer, so the seller
 * may write there. Declared by a channel that has no messages in its API but
 * forwards mail sent to the order's address (InPost Von Halsky). A channel that
 * masks the address without forwarding it must not declare this.
 */
export interface OrderEmailReachesBuyer {
  readonly orderEmailReachesBuyer: true;
}

export function isOrderEmailReachesBuyer<T extends object>(
  adapter: T
): adapter is T & OrderEmailReachesBuyer {
  return (adapter as Partial<OrderEmailReachesBuyer>).orderEmailReachesBuyer === true;
}

export function isBuyerThreadReader<T extends object>(
  adapter: T
): adapter is T & BuyerThreadReader {
  const c = adapter as Partial<BuyerThreadReader>;
  return (
    typeof c.listBuyerThreads === 'function' &&
    typeof c.getBuyerThread === 'function' &&
    typeof c.markBuyerThreadRead === 'function'
  );
}

export function isBuyerMessageSender<T extends object>(
  adapter: T
): adapter is T & BuyerMessageSender {
  const c = adapter as Partial<BuyerMessageSender>;
  return typeof c.buyerReplyLimits === 'function' && typeof c.replyToBuyer === 'function';
}

export function isOrderMessageTypeSender<T extends object>(
  adapter: T
): adapter is T & OrderMessageTypeSender {
  const c = adapter as Partial<OrderMessageTypeSender>;
  return (
    typeof c.listOrderMessageTypes === 'function' && typeof c.sendOrderMessageType === 'function'
  );
}

export function isOrderCustomerNoteWriter<T extends object>(
  adapter: T
): adapter is T & OrderCustomerNoteWriter {
  const c = adapter as Partial<OrderCustomerNoteWriter>;
  return (
    typeof c.getOrderCustomerNotes === 'function' && typeof c.writeOrderCustomerNote === 'function'
  );
}

export function readBuyerMessagesPanelName(adapter: object): string | null {
  const v = (adapter as Partial<BuyerMessagesElsewhere>).buyerMessagesPanelName;
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** Reads the buyer's comments on returns for an order (Erli). */
export interface BuyerReturnCommentReader {
  getBuyerReturnComments(input: { externalOrderId: string }): Promise<BuyerReturnComment[]>;
}

export function isBuyerReturnCommentReader<T extends object>(
  adapter: T
): adapter is T & BuyerReturnCommentReader {
  return (
    typeof (adapter as Partial<BuyerReturnCommentReader>).getBuyerReturnComments === 'function'
  );
}
