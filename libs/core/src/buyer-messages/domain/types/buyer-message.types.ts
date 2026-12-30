/**
 * Buyer Message Types (#3608)
 *
 * The neutral vocabulary every channel's buyer-messaging adapter speaks, and
 * the persisted thread metadata core keeps so unread state is known without
 * opening each thread. What a given channel can do differs a lot (D25 in
 * #3521): only some read, only some reply, and the limits differ per channel
 * and per thread kind. So every limit here is DECLARED by the adapter, never a
 * constant in core or in the frontend.
 *
 * Domain-only: no framework dependencies.
 *
 * @module libs/core/src/buyer-messages/domain/types
 */

import type { MarketplaceCursor } from '@openlinker/core/integrations';

import type { OrderEmailContact } from './order-email.types';

/** Cursor keys on `connection_cursors`, and the poll job type. */
export const BUYER_MESSAGES_LAST_CHECKED_KEY = 'buyerMessages.lastCheckedAt';
export const BUYER_MESSAGES_ACCESS_MISSING_KEY = 'buyerMessages.accessMissingAt';
/** The `since` watermark of the next sweep, written only when a sweep completes. */
export const BUYER_MESSAGES_WATERMARK_KEY = 'buyerMessages.watermark';
/**
 * The sweep in flight (`BuyerSweepState` as JSON), so a poll resumes where the
 * last one stopped instead of re-reading the first pages. Empty when no sweep
 * is open.
 */
export const BUYER_MESSAGES_SWEEP_KEY = 'buyerMessages.sweep';
/** The last channel order id the orphan lookup reached; empty when it starts from the first one. */
export const BUYER_MESSAGES_ORPHAN_AFTER_KEY = 'buyerMessages.orphanAfter';
export const BUYER_MESSAGES_POLL_JOB_TYPE = 'marketplace.buyerMessages.poll';

/** A plain conversation, or a claim (Allegro `/sale/issues`, `POST_PURCHASE_ISSUE`). */
export const BuyerThreadKindValues = ['conversation', 'claim'] as const;
export type BuyerThreadKind = (typeof BuyerThreadKindValues)[number];

/** `system` is the channel itself speaking (an Allegro claim's automatic notes, #4624), never the seller. */
export const BuyerMessageAuthorValues = ['buyer', 'seller', 'system'] as const;
export type BuyerMessageAuthor = (typeof BuyerMessageAuthorValues)[number];

export interface BuyerMessageAttachment {
  /** The channel's id for downloading it later, when it has one. */
  externalId: string | null;
  fileName: string;
  sizeBytes: number | null;
  mimeType: string | null;
}

/** One message, as the channel reports it. Bodies are PII: never persisted when OL_STORE_PII=false. */
export interface IncomingBuyerMessage {
  externalMessageId: string;
  author: BuyerMessageAuthor;
  text: string;
  /** ISO 8601, the channel's own instant. */
  createdAt: string;
  attachments: BuyerMessageAttachment[];
}

/** A thread's metadata as the channel reports it. */
export interface IncomingBuyerThread {
  externalThreadId: string;
  kind: BuyerThreadKind;
  /** Null for a pre-sale question, which belongs to an offer, not an order. */
  externalOrderId: string | null;
  /** Set for a pre-sale question: the offer it is about. */
  offer: { externalOfferId: string; title: string | null } | null;
  subject: string | null;
  /** The buyer's login or name. PII. */
  buyerLabel: string | null;
  /** ISO 8601. */
  lastMessageAt: string | null;
  lastMessageAuthor: BuyerMessageAuthor | null;
  /** First characters of the last message. PII. */
  lastMessagePreview: string | null;
  /** The channel says the seller has not read it. */
  unreadAtSource: boolean;
  /** A claim's status in the channel's own words; null for a conversation. */
  claimStatus: string | null;
  /** The reply deadline the channel reports for a claim. Never computed by OpenLinker. */
  claimReplyDeadlineAt: string | null;
  /** No more replies are possible (closed claim, closed thread). */
  closed: boolean;
  /** Deep link to the thread in the channel's own panel. */
  channelUrl: string | null;
}

export interface BuyerThreadFeedInput {
  /** Paging within one sweep; null starts the sweep. */
  fromCursor: MarketplaceCursor | null;
  /**
   * Only threads with activity at or after this instant (ISO) matter; null on
   * the first sweep, when the adapter picks its own look-back window.
   */
  since: string | null;
  limit: number;
}

export interface BuyerThreadFeedOutput {
  threads: IncomingBuyerThread[];
  /** Null when the sweep is complete. */
  nextCursor: MarketplaceCursor | null;
}

export interface BuyerThreadRef {
  externalThreadId: string;
  kind: BuyerThreadKind;
}

export interface BuyerThreadContents {
  thread: IncomingBuyerThread;
  messages: IncomingBuyerMessage[];
}

/** What a reply may carry, declared by the adapter per thread kind. */
export interface BuyerReplyLimits {
  maxTextLength: number;
  /** Null when the channel takes no files. */
  attachments: { maxCount: number; maxBytes: number; mimeTypes: string[] } | null;
}

export interface BuyerReplyFile {
  fileName: string;
  mimeType: string;
  content: Uint8Array;
}

export interface BuyerReplyCommand extends BuyerThreadRef {
  text: string;
  files: BuyerReplyFile[];
}

export interface BuyerReplyResult {
  externalMessageId: string | null;
  /** The channel's instant; null when it reports none. */
  sentAt: string | null;
  /**
   * False when the channel saved the reply but did not email the buyer, so the
   * buyer sees it only in their account. Absent when the channel does not say.
   */
  buyerEmailed?: boolean;
}

/** A sent reply and whether the channel emailed it to the buyer (null: the channel does not say). */
export interface BuyerReplyOutcome {
  thread: BuyerThreadRecord;
  buyerEmailed: boolean | null;
}

/** One message type a channel allows for one order (Amazon `getMessagingActionsForOrder`). */
export interface OrderMessageType {
  /** The channel's own id for the type, e.g. `sendInvoice`. */
  id: string;
  /** Null when the type takes no text. */
  text: { maxLength: number } | null;
  /** Null when the type takes no files. */
  files: { minCount: number; maxCount: number } | null;
  /** The type also needs a coverage start and end date (Amazon warranty). */
  needsCoverageDates: boolean;
}

export interface OrderMessageTypeCommand {
  externalOrderId: string;
  typeId: string;
  text: string | null;
  files: BuyerReplyFile[];
  coverage: { startDate: string; endDate: string } | null;
}

/** A note the buyer can see on the order (WooCommerce customer note, Shoper public note). */
export interface OrderCustomerNote {
  text: string;
  /** ISO 8601, or null when the channel keeps a single note with no history. */
  createdAt: string | null;
}

export interface OrderCustomerNotes {
  /** `append` adds a note (WooCommerce); `replace` overwrites the single note (Shoper). */
  mode: 'append' | 'replace';
  notes: OrderCustomerNote[];
  /** A seller-only note the channel keeps beside it, read-only here (Shoper). */
  privateNote: string | null;
}

/** Persisted thread metadata (no bodies). */
export interface BuyerThreadRecordInput {
  connectionId: string;
  externalThreadId: string;
  kind: BuyerThreadKind;
  internalOrderId: string | null;
  externalOrderId: string | null;
  offerExternalId: string | null;
  offerTitle: string | null;
  subject: string | null;
  buyerLabel: string | null;
  lastMessageAt: Date | null;
  lastMessageAuthor: BuyerMessageAuthor | null;
  lastMessagePreview: string | null;
  unreadAtSource: boolean;
  claimStatus: string | null;
  claimReplyDeadlineAt: Date | null;
  closed: boolean;
  channelUrl: string | null;
}

export const BuyerInboxFilterValues = ['all', 'unread', 'awaiting', 'claim'] as const;
export type BuyerInboxFilter = (typeof BuyerInboxFilterValues)[number];

export interface BuyerInboxQuery {
  filter: BuyerInboxFilter;
  connectionId?: string;
  limit: number;
  offset: number;
}

/** A persisted thread (metadata only). */
export interface BuyerThreadRecord extends BuyerThreadRecordInput {
  id: string;
  unread: boolean;
  /** Read, the buyer wrote last, and the thread is still open: the seller owes an answer. */
  awaitingReply: boolean;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** One page of threads as stored, before the order numbers are attached. */
export interface BuyerThreadPage {
  items: BuyerThreadRecord[];
  total: number;
  counts: Record<BuyerInboxFilter, number>;
}

export interface BuyerInboxPage {
  /** Each thread with the order number the operator knows it by (`null` without an order). */
  items: Array<BuyerThreadRecord & { orderNumber: string | null }>;
  total: number;
  counts: Record<BuyerInboxFilter, number>;
}

/** What one connection's channel lets OpenLinker do with buyer messages. Codes only; copy is the frontend's. */
export interface BuyerContactCapabilities {
  connectionId: string;
  connectionName: string;
  platformType: string;
  /** The channel's threads are read and listed in the inbox. */
  readsThreads: boolean;
  /** How the seller can reach the buyer from OpenLinker. */
  reply: 'message' | 'message-types' | 'customer-note' | 'email' | 'none';
  /** Limits for a conversation reply and a claim reply; null when the channel takes no reply. */
  replyLimits: { conversation: BuyerReplyLimits; claim: BuyerReplyLimits } | null;
  /** Where the buyer's messages live when OpenLinker cannot read them (`Seller Central`). */
  messagesPanelName: string | null;
  /** The channel reports the buyer's return comments for an order. */
  readsReturnComments: boolean;
  /** The connection has no permission to read buyer messages (e.g. a missing OAuth scope). */
  accessMissing: boolean;
  /** When OpenLinker last checked the channel for new threads (ISO), null when never. */
  lastCheckedAt: string | null;
}

/** A buyer's comment on a return (Erli `returns[].comment`). */
export interface BuyerReturnComment {
  text: string;
  /** The channel's reason code, verbatim. */
  reason: string | null;
  createdAt: string | null;
}

/** Everything the order page's contact card needs, each part with its own failure. */
export interface OrderBuyerContact {
  internalOrderId: string;
  capabilities: BuyerContactCapabilities | null;
  threads: BuyerThreadRecord[];
  customerNotes: OrderCustomerNotes | null;
  messageTypes: OrderMessageType[] | null;
  returnComments: BuyerReturnComment[] | null;
  /** Set only where the seller reaches the buyer by email (`reply: 'email'`). */
  email: OrderEmailContact | null;
  /** Parts that could not be read this time; the UI shows an error for them, never an empty state. */
  failedParts: Array<'customerNotes' | 'messageTypes' | 'returnComments' | 'email'>;
}

export interface OpenedBuyerThread {
  record: BuyerThreadRecord;
  messages: IncomingBuyerMessage[];
  /** Null when the channel takes no reply in this thread (closed, or no sender). */
  replyLimits: BuyerReplyLimits | null;
  /** Bodies were fetched now and not stored (OL_STORE_PII=false). */
  bodiesNotStored: boolean;
}

export interface BuyerPollResult {
  skipped: 'no-reader' | 'access-missing' | null;
  threadsSeen: number;
  ordersTouched: number;
  /** Threads stored before their order was imported that this poll linked to it. */
  threadsLinked?: number;
  /** The sweep reached the end of the channel's changes; false means the next poll resumes it. */
  sweepCompleted?: boolean;
}

/** A sweep that spans several polls: the adapter cursor and the `since` it was started with. */
export interface BuyerSweepState {
  cursor: string;
  since: string | null;
  /** When the sweep started (ISO); the watermark moves to this, minus an overlap, when it completes. */
  startedAt: string;
}

/**
 * Why a channel refused a buyer message (#3608 review). Codes only: the
 * frontend picks the sentence. `channel-refused` is the one reason that comes
 * with the channel's own words (`providerMessage`); every other reason is
 * something OpenLinker knows and says in its own copy.
 */
export const BuyerMessageRefusalReasonValues = [
  'channel-refused',
  'text-too-long',
  'files-not-supported',
  'file-required',
  'thread-not-found',
  'module-not-configured',
  'module-outdated',
  'no-employee',
  'message-not-valid',
  'message-type-not-offered',
  'order-not-on-channel',
  'no-buyer-email',
  'no-mailbox',
  'email-not-sent',
  'email-result-unknown',
] as const;
export type BuyerMessageRefusalReason = (typeof BuyerMessageRefusalReasonValues)[number];

/** A buyer-contact action a channel may not offer, for `BuyerMessageActionNotOfferedError`. */
export type BuyerMessageAction =
  | 'BuyerMessageSender'
  | 'OrderMessageTypeSender'
  | 'OrderCustomerNoteWriter'
  | 'OrderEmailReachesBuyer';
