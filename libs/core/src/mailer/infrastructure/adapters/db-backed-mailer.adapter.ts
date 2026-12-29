/**
 * DB-Backed Mailer Adapter
 *
 * Bound to `MAILER_TOKEN`. A message naming a mailbox goes out through that
 * mailbox; anything else through the mailbox chosen for account emails. With
 * mailboxes present but none chosen, account emails are logged, not sent.
 * Only an install with no mailbox at all still reads the legacy transport
 * through `IMailerSettingsService` (DB row → env var fallback → console).
 *
 * **No cache.** Mirrors `MultiProviderAiCompletionAdapter`'s read-through
 * model: the settings lookup is a singleton-row PK query (plus, for SMTP,
 * one encrypted-credential lookup) — sub-millisecond, dwarfed by the actual
 * SMTP round-trip. Read-through buys instant cross-process visibility of an
 * admin settings change with no TTL window and no invalidator port.
 *
 * @module libs/core/src/mailer/infrastructure/adapters
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { createTransport } from 'nodemailer';
import { IMailerSettingsService } from '../../application/services/mailer-settings.service.interface';
import { IMailboxService } from '../../application/services/mailbox.service.interface';
import { MailboxNotFoundException } from '../../domain/exceptions/mailbox-not-found.exception';
import type { ResolvedMailboxTransport } from '../../domain/types/mailbox.types';
import { MAILBOX_SERVICE_TOKEN, MAILER_SETTINGS_SERVICE_TOKEN } from '../../mailer.tokens';
import type { EmailMessage, MailerPort } from '@openlinker/core/users';
import { ConsoleMailerAdapter } from './console-mailer.adapter';
import { SmtpMailerAdapter, type SmtpTransport } from './smtp-mailer.adapter';

@Injectable()
export class DbBackedMailerAdapter implements MailerPort {
  private readonly logger = new Logger(DbBackedMailerAdapter.name);

  constructor(
    @Inject(MAILER_SETTINGS_SERVICE_TOKEN)
    private readonly settings: IMailerSettingsService,
    @Inject(MAILBOX_SERVICE_TOKEN)
    private readonly mailboxes: IMailboxService
  ) {}

  async sendEmail(message: EmailMessage): Promise<void> {
    // A named mailbox that no longer exists must not fall back to another one:
    // that would send a buyer email from an address nobody chose (#4472).
    if (message.mailboxId !== undefined) {
      const mailbox = await this.mailboxes.resolveTransport(message.mailboxId);
      if (!mailbox) throw new MailboxNotFoundException(message.mailboxId);
      return this.sendThroughMailbox(mailbox, message);
    }

    const account = await this.mailboxes.resolveAccountTransport();
    if (account) return this.sendThroughMailbox(account, message);

    // Once mailboxes exist, "no account mailbox" means what the Mailboxes page
    // says: account emails are not sent (only logged). The legacy "Mail"
    // settings / MAIL_* env still serve an install that has no mailbox yet.
    if (await this.mailboxes.hasAny()) {
      this.logger.warn('[mail] no mailbox is chosen for account emails, so this one is not sent');
      await new ConsoleMailerAdapter().sendEmail(message);
      return;
    }

    const config = await this.settings.resolveTransportConfig();

    if (config.transport !== 'smtp' || !config.smtpHost) {
      await new ConsoleMailerAdapter().sendEmail(message);
      return;
    }

    const transporter = createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth: config.smtpUser
        ? { user: config.smtpUser, pass: config.smtpPassword ?? undefined }
        : undefined,
    });
    const adapter = new SmtpMailerAdapter(
      transporter as unknown as SmtpTransport,
      config.fromAddress
    );

    this.logger.debug(
      `[mail] route host=${config.smtpHost} port=${config.smtpPort} secure=${config.smtpSecure}`
    );
    await adapter.sendEmail(message);
  }

  private async sendThroughMailbox(
    mailbox: ResolvedMailboxTransport,
    message: EmailMessage
  ): Promise<void> {
    const transporter = createTransport({
      host: mailbox.smtpHost,
      port: mailbox.smtpPort,
      secure: mailbox.smtpSecure,
      // An empty login is the mailbox migrated from an auth-less relay (#4472).
      auth: mailbox.smtpUser
        ? { user: mailbox.smtpUser, pass: mailbox.smtpPassword ?? undefined }
        : undefined,
    });
    const adapter = new SmtpMailerAdapter(transporter as unknown as SmtpTransport, mailbox.from);
    this.logger.debug(`[mail] route mailbox=${mailbox.mailboxId} host=${mailbox.smtpHost}`);
    // The From belongs to the mailbox; a caller's own `from` would be rewritten
    // or refused by the provider, so it is dropped here.
    await adapter.sendEmail({
      ...message,
      from: undefined,
      replyTo: message.replyTo ?? mailbox.replyTo ?? undefined,
    });
  }
}
