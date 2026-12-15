/**
 * Mailbox Domain Entity
 *
 * One SMTP mailbox OpenLinker can send from (#4472). Buyer emails pick a mailbox
 * per connection through automation rules; one mailbox may also be chosen for
 * OpenLinker's own account emails (`isAccount`). The password is not on the
 * entity: it lives encrypted in `integration_credentials` under `credentialsRef`.
 *
 * @module mailer/domain/entities
 */
export class Mailbox {
  constructor(
    public readonly id: string,
    public readonly fromAddress: string,
    public readonly fromName: string,
    public readonly replyTo: string | null,
    public readonly smtpHost: string,
    public readonly smtpPort: number,
    public readonly smtpSecure: boolean,
    public readonly smtpUser: string,
    public readonly credentialsRef: string,
    public readonly isAccount: boolean,
    public readonly lastTestAt: Date | null,
    public readonly lastTestError: string | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date
  ) {}
}
