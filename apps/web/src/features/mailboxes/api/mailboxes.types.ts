/**
 * Mailboxes Types (#4472)
 *
 * The browser's view of the `/mailer/mailboxes` endpoints: every mailbox
 * OpenLinker sends from, what uses it, and the one mailbox chosen for
 * OpenLinker's own account emails. The password is write-only.
 *
 * @module apps/web/src/features/mailboxes/api
 */

export interface MailboxUsage {
  /** Chosen for OpenLinker's own account emails. */
  account: boolean;
  /** Connections whose default buyer mailbox this is. */
  connections: { id: string; name: string }[];
  /** Automation rules whose send-email step picks it for some connection. */
  /** `trigger` names the page the rule is listed on (`/automations/:trigger`). */
  rules: { id: string; name: string; trigger: string }[];
}

export interface MailboxView {
  id: string;
  fromAddress: string;
  fromName: string;
  replyTo: string | null;
  smtpHost: string;
  smtpPort: number;
  /** True means implicit TLS (465). */
  smtpSecure: boolean;
  smtpUser: string;
  passwordConfigured: boolean;
  lastTestAt: string | null;
  /** Null means the last test passed, or there was none yet when `lastTestAt` is null. */
  lastTestError: string | null;
  usage: MailboxUsage;
}

export interface MailboxesList {
  accountMailboxId: string | null;
  mailboxes: MailboxView[];
}

export interface CreateMailboxInput {
  fromAddress: string;
  fromName: string;
  replyTo?: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  password: string;
}

/** A PATCH; an absent password keeps the stored one. */
export type UpdateMailboxInput = Partial<CreateMailboxInput>;

export interface MailboxTestResult {
  status: 'sent' | 'failed';
  to: string;
  message: string | null;
  mailbox: MailboxView;
}

/** The value a rule or a connection uses for "do not send from any mailbox". */
export const NO_MAILBOX = 'none';
