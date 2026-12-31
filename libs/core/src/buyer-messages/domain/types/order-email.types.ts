/**
 * Order Email Types (#4735)
 *
 * An email the seller writes to the buyer of one order, for a channel that has
 * no messages in its API but forwards mail sent to the order's address
 * (`OrderEmailReachesBuyer`). OpenLinker sends it, so OpenLinker is the only
 * place that holds what was written.
 *
 * @module libs/core/src/buyer-messages/domain/types
 */
export const ORDER_EMAIL_SUBJECT_MAX = 200;
export const ORDER_EMAIL_TEXT_MAX = 5000;

/**
 * `sending` is written before the mail server is called. A row that stays there
 * belongs to a send that never reported back: nobody knows whether it went out.
 */
export const OrderEmailStatusValues = ['sending', 'sent', 'failed'] as const;
export type OrderEmailStatus = (typeof OrderEmailStatusValues)[number];

/** A claimed send. `recipient`, `subject` and `text` are null when `OL_STORE_PII=false`. */
export interface ClaimOrderEmailInput {
  /** Minted by the client for one press of "Send", so a repeat is the same row. */
  id: string;
  internalOrderId: string;
  connectionId: string;
  mailboxId: string;
  recipient: string | null;
  subject: string | null;
  text: string | null;
  sentByUserId: string;
}

/** The recipient is left out on purpose: the operator sees who the buyer is on the order. */
export interface OrderEmailRecord {
  id: string;
  internalOrderId: string;
  status: OrderEmailStatus;
  /** Null when personal data is not stored, or was removed. */
  subject: string | null;
  text: string | null;
  sentByUserId: string;
  createdAt: Date;
}

/** Why the seller cannot write now; `ready` when they can. */
export const OrderEmailAvailabilityValues = ['ready', 'no-buyer-email', 'no-mailbox'] as const;
export type OrderEmailAvailability = (typeof OrderEmailAvailabilityValues)[number];

/** What the contact card needs to offer the email form. */
export interface OrderEmailContact {
  availability: OrderEmailAvailability;
  /** Where the buyer's answer goes: the mailbox's Reply-To, else its own address. */
  answersGoTo: string | null;
  maxSubjectLength: number;
  maxTextLength: number;
  /** Newest first. */
  emails: OrderEmailRecord[];
}

export interface SendOrderEmailInput {
  requestId: string;
  subject: string;
  text: string;
}
