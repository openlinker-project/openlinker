/**
 * Mailbox Not Found
 *
 * @module mailer/domain/exceptions
 */
export class MailboxNotFoundException extends Error {
  constructor(public readonly mailboxId: string) {
    super(`Mailbox not found: ${mailboxId}`);
    this.name = 'MailboxNotFoundException';
    Error.captureStackTrace(this, this.constructor);
  }
}
