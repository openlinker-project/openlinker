/**
 * Mailbox Service
 *
 * Manages the mailbox list (#4472) and resolves a mailbox into an SMTP
 * transport for the mailer adapter.
 *
 * @module mailer/application/services
 * @implements {IMailboxService}
 */
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@openlinker/shared/logging';
import {
  CREDENTIALS_SERVICE_TOKEN,
  CredentialNotFoundException,
  type ICredentialsService,
} from '@openlinker/core/integrations';
import { MAILBOX_REPOSITORY_TOKEN } from '../../mailer.tokens';
import type { Mailbox } from '../../domain/entities/mailbox.entity';
import { MailboxNotFoundException } from '../../domain/exceptions/mailbox-not-found.exception';
import { MailboxRepositoryPort } from '../../domain/ports/mailbox-repository.port';
import { MAILER_SMTP_CREDENTIALS_REF } from '../../domain/types/mailer-credentials.types';
import {
  mailboxCredentialsRef,
  type MailboxInput,
  type MailboxPatch,
  type MailboxView,
  type ResolvedMailboxTransport,
} from '../../domain/types/mailbox.types';
import type { IMailboxService } from './mailbox.service.interface';

@Injectable()
export class MailboxService implements IMailboxService {
  private readonly logger = new Logger(MailboxService.name);

  constructor(
    @Inject(MAILBOX_REPOSITORY_TOKEN) private readonly repository: MailboxRepositoryPort,
    @Inject(CREDENTIALS_SERVICE_TOKEN) private readonly credentials: ICredentialsService,
    private readonly configService: ConfigService
  ) {}

  async list(): Promise<MailboxView[]> {
    const rows = await this.repository.list();
    return Promise.all(rows.map((row) => this.toView(row)));
  }

  async get(id: string): Promise<MailboxView> {
    return this.toView(await this.require(id));
  }

  async create(input: MailboxInput, password: string, actorUserId?: string): Promise<MailboxView> {
    const id = randomUUID();
    const ref = mailboxCredentialsRef(id);
    await this.writePassword(ref, password);
    const created = await this.repository.create(id, input, ref);
    this.logger.log('mailbox.create', { mailboxId: id, actor: actorUserId ?? 'system' });
    return this.toView(created);
  }

  async update(
    id: string,
    patch: MailboxPatch,
    password?: string,
    actorUserId?: string
  ): Promise<MailboxView> {
    const existing = await this.require(id);
    if (password !== undefined) {
      // A mailbox migrated from the old "Mail" settings shares the legacy ref
      // with every other migrated mailbox, so its first own password moves it
      // to a ref of its own instead of changing theirs (#4472).
      // Two writes, credential first: if the repoint fails, the mailbox keeps
      // the legacy ref, and a retry overwrites the same `mailbox:{id}`.
      if (existing.credentialsRef === MAILER_SMTP_CREDENTIALS_REF) {
        const ref = mailboxCredentialsRef(id);
        await this.writePassword(ref, password);
        await this.repository.setCredentialsRef(id, ref);
      } else {
        await this.writePassword(existing.credentialsRef, password);
      }
    }
    const updated = await this.repository.update(id, patch);
    if (!updated) throw new MailboxNotFoundException(id);
    this.logger.log('mailbox.update', { mailboxId: id, actor: actorUserId ?? 'system' });
    return this.toView(updated);
  }

  async delete(id: string, actorUserId?: string): Promise<void> {
    const existing = await this.require(id);
    await this.repository.delete(id);
    // The legacy ref still backs the old "Mail" settings fallback, so it stays.
    if (existing.credentialsRef !== MAILER_SMTP_CREDENTIALS_REF) {
      try {
        await this.credentials.delete(existing.credentialsRef);
      } catch (error) {
        if (!(error instanceof CredentialNotFoundException)) throw error;
      }
    }
    this.logger.log('mailbox.delete', { mailboxId: id, actor: actorUserId ?? 'system' });
  }

  async setAccountMailbox(id: string | null, actorUserId?: string): Promise<void> {
    if (id !== null) await this.require(id);
    await this.repository.setAccount(id);
    this.logger.log('mailbox.set_account', { mailboxId: id, actor: actorUserId ?? 'system' });
  }

  async recordTest(id: string, error: string | null): Promise<void> {
    await this.repository.recordTest(id, new Date(), error);
  }

  async resolveTransport(id: string): Promise<ResolvedMailboxTransport | null> {
    const row = await this.repository.findById(id);
    return row ? this.toTransport(row) : null;
  }

  async resolveAccountTransport(): Promise<ResolvedMailboxTransport | null> {
    const row = await this.repository.findAccount();
    return row ? this.toTransport(row) : null;
  }

  async hasAny(): Promise<boolean> {
    return this.repository.hasAny();
  }

  private async require(id: string): Promise<Mailbox> {
    const row = await this.repository.findById(id);
    if (!row) throw new MailboxNotFoundException(id);
    return row;
  }

  private async toView(row: Mailbox): Promise<MailboxView> {
    return {
      id: row.id,
      fromAddress: row.fromAddress,
      fromName: row.fromName,
      replyTo: row.replyTo,
      smtpHost: row.smtpHost,
      smtpPort: row.smtpPort,
      smtpSecure: row.smtpSecure,
      smtpUser: row.smtpUser,
      isAccount: row.isAccount,
      passwordConfigured: (await this.readPassword(row.credentialsRef)) !== null,
      lastTestAt: row.lastTestAt,
      lastTestError: row.lastTestError,
    };
  }

  private async toTransport(row: Mailbox): Promise<ResolvedMailboxTransport> {
    return {
      mailboxId: row.id,
      smtpHost: row.smtpHost,
      smtpPort: row.smtpPort,
      smtpSecure: row.smtpSecure,
      smtpUser: row.smtpUser,
      smtpPassword: await this.readPassword(row.credentialsRef),
      from: formatFrom(row.fromName, row.fromAddress),
      replyTo: row.replyTo,
    };
  }

  private async writePassword(ref: string, password: string): Promise<void> {
    try {
      await this.credentials.update(ref, { credentialsJson: { password } });
    } catch (error) {
      if (!(error instanceof CredentialNotFoundException)) throw error;
      await this.credentials.create({
        ref,
        platformType: 'mailer',
        credentialsJson: { password },
      });
    }
  }

  private async readPassword(ref: string): Promise<string | null> {
    try {
      const password = (await this.credentials.getByRef(ref)).credentialsJson?.password;
      return typeof password === 'string' ? password : null;
    } catch (error) {
      if (!(error instanceof CredentialNotFoundException)) throw error;
      // The mailbox migrated from the old "Mail" settings keeps that settings'
      // env fallback, so an env-only install sends exactly as before (#4472).
      return ref === MAILER_SMTP_CREDENTIALS_REF
        ? (this.configService.get<string>('MAIL_SMTP_PASSWORD') ?? null)
        : null;
    }
  }
}

/** `"Name" <address>`, quoting the name so a comma or angle bracket cannot split it. */
export function formatFrom(name: string, address: string): string {
  const clean = name.replace(/["\\\r\n]/g, '').trim();
  return clean ? `"${clean}" <${address}>` : address;
}
