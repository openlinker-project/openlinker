/**
 * Mailbox types
 *
 * Inputs and views for the mailbox list (#4472).
 *
 * @module mailer/domain/types
 */

/** Credentials ref for a mailbox created through the API. */
export function mailboxCredentialsRef(mailboxId: string): string {
  return `mailbox:${mailboxId}`;
}

export interface MailboxInput {
  fromAddress: string;
  fromName: string;
  replyTo: string | null;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
}

export type MailboxPatch = Partial<MailboxInput>;

export interface MailboxView extends MailboxInput {
  id: string;
  isAccount: boolean;
  passwordConfigured: boolean;
  lastTestAt: Date | null;
  lastTestError: string | null;
}

/** What the mailer adapter needs to open a transport for one mailbox. */
export interface ResolvedMailboxTransport {
  mailboxId: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string | null;
  /** RFC 5322 From, with the display name: `"Name" <address>`. */
  from: string;
  replyTo: string | null;
}
