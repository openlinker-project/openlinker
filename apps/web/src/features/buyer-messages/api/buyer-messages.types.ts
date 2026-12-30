/**
 * Buyer messages - wire types (#3609)
 *
 * Mirrors `@openlinker/core/buyer-messages` as the API sends it (dates are ISO
 * strings). What a channel can do comes ONLY from `BuyerContactCapabilities`;
 * no component branches on a platform name.
 *
 * @module apps/web/src/features/buyer-messages/api
 */
export type BuyerThreadKind = 'conversation' | 'claim';
export type BuyerMessageAuthor = 'buyer' | 'seller' | 'system';
export type BuyerInboxFilter = 'all' | 'unread' | 'awaiting' | 'claim';

export interface BuyerReplyLimits {
  maxTextLength: number;
  attachments: { maxCount: number; maxBytes: number; mimeTypes: string[] } | null;
}

export interface BuyerContactCapabilities {
  connectionId: string;
  connectionName: string;
  platformType: string;
  readsThreads: boolean;
  reply: 'message' | 'message-types' | 'customer-note' | 'email' | 'none';
  replyLimits: { conversation: BuyerReplyLimits; claim: BuyerReplyLimits } | null;
  messagesPanelName: string | null;
  readsReturnComments: boolean;
  accessMissing: boolean;
  lastCheckedAt: string | null;
}

export interface BuyerThread {
  id: string;
  connectionId: string;
  externalThreadId: string;
  kind: BuyerThreadKind;
  internalOrderId: string | null;
  externalOrderId: string | null;
  offerExternalId: string | null;
  offerTitle: string | null;
  subject: string | null;
  buyerLabel: string | null;
  lastMessageAt: string | null;
  lastMessageAuthor: BuyerMessageAuthor | null;
  lastMessagePreview: string | null;
  unread: boolean;
  awaitingReply: boolean;
  claimStatus: string | null;
  claimReplyDeadlineAt: string | null;
  closed: boolean;
  channelUrl: string | null;
}

export interface BuyerMessageAttachment {
  externalId: string | null;
  fileName: string;
  sizeBytes: number | null;
  mimeType: string | null;
}

export interface BuyerMessage {
  externalMessageId: string;
  author: BuyerMessageAuthor;
  text: string;
  createdAt: string;
  attachments: BuyerMessageAttachment[];
}

export interface OpenedBuyerThread {
  record: BuyerThread;
  messages: BuyerMessage[];
  replyLimits: BuyerReplyLimits | null;
  bodiesNotStored: boolean;
}

export interface OrderMessageType {
  id: string;
  text: { maxLength: number } | null;
  files: { minCount: number; maxCount: number } | null;
  needsCoverageDates: boolean;
}

export interface OrderCustomerNotes {
  mode: 'append' | 'replace';
  notes: Array<{ text: string; createdAt: string | null }>;
  privateNote: string | null;
}

export interface BuyerReturnComment {
  text: string;
  reason: string | null;
  createdAt: string | null;
}

/** An email the seller sent to the buyer from this order; no text where personal data is not kept. */
export interface OrderEmail {
  id: string;
  /** `sending` that stays: nobody knows whether it went out. */
  status: 'sending' | 'sent' | 'failed';
  subject: string | null;
  text: string | null;
  sentByName: string | null;
  createdAt: string;
}

export interface OrderEmailContact {
  availability: 'ready' | 'no-buyer-email' | 'no-mailbox';
  /** The address the buyer's answer goes to. */
  answersGoTo: string | null;
  maxSubjectLength: number;
  maxTextLength: number;
  /** Newest first. */
  emails: OrderEmail[];
}

export type OrderContactPart = 'customerNotes' | 'messageTypes' | 'returnComments' | 'email';

export interface OrderBuyerContact {
  internalOrderId: string;
  capabilities: BuyerContactCapabilities | null;
  threads: BuyerThread[];
  customerNotes: OrderCustomerNotes | null;
  messageTypes: OrderMessageType[] | null;
  returnComments: BuyerReturnComment[] | null;
  /** Set only where the seller reaches the buyer by email. */
  email: OrderEmailContact | null;
  failedParts: OrderContactPart[];
}

export interface BuyerInboxPage {
  items: Array<BuyerThread & { orderNumber: string | null }>;
  total: number;
  counts: Record<BuyerInboxFilter, number>;
  connections: BuyerContactCapabilities[];
}

export interface BuyerInboxParams {
  filter: BuyerInboxFilter;
  connectionId?: string;
  limit?: number;
  offset?: number;
}

/** A sent reply: the thread, and false in `buyerEmailed` when the channel did not email the buyer. */
export type BuyerReplyResponse = BuyerThread & { buyerEmailed: boolean | null };
