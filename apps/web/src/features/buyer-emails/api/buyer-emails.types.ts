/**
 * Buyer Emails Types (#3555)
 *
 * The browser's view of #3554's buyer emails. `apps/web` cannot import
 * `@openlinker/core` (#591), so the template vocabulary and the suppression
 * reasons are restated here; an unknown value from the API degrades to a
 * generic label rather than crashing the page.
 *
 * @module apps/web/src/features/buyer-emails/api
 */

/** The four templates, in the order the settings page lists them. */
export const BUYER_EMAIL_TEMPLATE_VALUES = [
  'order-confirmed',
  'shipped',
  'document-issued',
  'return-received',
] as const;
export type BuyerEmailTemplate = (typeof BUYER_EMAIL_TEMPLATE_VALUES)[number];

/** The templates a marketplace connection may send (order confirmation is the shop's). */
export const MARKETPLACE_BUYER_EMAIL_TEMPLATES: readonly BuyerEmailTemplate[] = [
  'shipped',
  'document-issued',
  'return-received',
];

export function isBuyerEmailTemplate(value: unknown): value is BuyerEmailTemplate {
  return (
    typeof value === 'string' && (BUYER_EMAIL_TEMPLATE_VALUES as readonly string[]).includes(value)
  );
}

/** The From belongs to the mailbox (#4472), so a template carries only its reply-to. */
export interface BuyerEmailTemplateSettings {
  enabled: boolean;
  replyTo?: string;
}

export interface BuyerEmailsSettings {
  enabled: boolean;
  templates: Partial<Record<BuyerEmailTemplate, BuyerEmailTemplateSettings>>;
  /** The connection's default buyer mailbox (#4472); kept on every write of this object. */
  mailboxId?: string;
}

/**
 * `pending` is the send slot claimed before the mailer runs (#3554): a send in
 * flight, or one whose process died mid-send. Never shown as sent.
 */
export type BuyerEmailOutcome = 'pending' | 'sent' | 'suppressed' | 'bounced';

/**
 * The suppression reasons about the sender mailbox (#4472): `no-mailbox` - the
 * rule picked none and the connection has no default; `mailbox-off` - the rule
 * deliberately sends nothing for this connection. Other reasons stay open
 * strings shown with the server's own message.
 */
export const MAILBOX_SUPPRESSION_REASON_VALUES = ['no-mailbox', 'mailbox-off'] as const;
export type MailboxSuppressionReason = (typeof MAILBOX_SUPPRESSION_REASON_VALUES)[number];

export function isMailboxSuppressionReason(value: string | null): value is MailboxSuppressionReason {
  return value !== null && (MAILBOX_SUPPRESSION_REASON_VALUES as readonly string[]).includes(value);
}

/** One row of `GET /orders/:id/buyer-emails`. Carries no recipient address. */
export interface BuyerEmailDelivery {
  id: string;
  connectionId: string;
  templateKey: string;
  subjectRef: string;
  outcome: BuyerEmailOutcome;
  suppressionReason: string | null;
  suppressionMessage: string | null;
  /** The mailbox it went out from (#4472); null when none was resolved or the row predates mailboxes. */
  mailboxId?: string | null;
  createdAt: string;
}

export interface SendBuyerEmailTestInput {
  /** The channel whose sender the test uses; absent: the account-email mailbox (#4472). */
  connectionId?: string;
  /** One of the buyer emails; absent for any other rule's email (#4472). */
  templateKey?: BuyerEmailTemplate;
  to: string;
  subject: string;
  body: string;
  /** `'html'`: `body` is the formatted editor content (#4472). */
  bodyFormat?: 'text' | 'html';
  /** The editor's senders, saved or not, so the test leaves from the address on screen. */
  senders?: Record<string, string>;
}
