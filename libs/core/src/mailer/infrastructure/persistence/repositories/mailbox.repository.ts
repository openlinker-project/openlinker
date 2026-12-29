/**
 * Mailbox Repository
 *
 * TypeORM implementation of {@link MailboxRepositoryPort} (#4472).
 *
 * @module mailer/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Mailbox } from '../../../domain/entities/mailbox.entity';
import type { MailboxRepositoryPort } from '../../../domain/ports/mailbox-repository.port';
import type { MailboxInput, MailboxPatch } from '../../../domain/types/mailbox.types';
import { MailboxOrmEntity } from '../entities/mailbox.orm-entity';

@Injectable()
export class MailboxRepository implements MailboxRepositoryPort {
  constructor(
    @InjectRepository(MailboxOrmEntity)
    private readonly orm: Repository<MailboxOrmEntity>
  ) {}

  async list(): Promise<Mailbox[]> {
    const rows = await this.orm.find({ order: { createdAt: 'ASC' } });
    return rows.map((row) => this.toDomain(row));
  }

  async findById(id: string): Promise<Mailbox | null> {
    const row = await this.orm.findOne({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async findAccount(): Promise<Mailbox | null> {
    const row = await this.orm.findOne({ where: { isAccount: true } });
    return row ? this.toDomain(row) : null;
  }

  async create(id: string, input: MailboxInput, credentialsRef: string): Promise<Mailbox> {
    await this.orm.insert({ id, ...input, credentialsRef, isAccount: false });
    return this.toDomain(await this.orm.findOneOrFail({ where: { id } }));
  }

  async update(id: string, patch: MailboxPatch): Promise<Mailbox | null> {
    if (Object.keys(patch).length > 0) {
      await this.orm.update({ id }, { ...patch, updatedAt: new Date() });
    }
    return this.findById(id);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.orm.delete({ id });
    return (result.affected ?? 0) > 0;
  }

  async setAccount(id: string | null): Promise<void> {
    await this.orm.manager.transaction(async (tx) => {
      await tx.update(MailboxOrmEntity, { isAccount: true }, { isAccount: false });
      if (id !== null) {
        await tx.update(MailboxOrmEntity, { id }, { isAccount: true });
      }
    });
  }

  async recordTest(id: string, at: Date, error: string | null): Promise<void> {
    await this.orm.update({ id }, { lastTestAt: at, lastTestError: error });
  }

  async setCredentialsRef(id: string, credentialsRef: string): Promise<void> {
    await this.orm.update({ id }, { credentialsRef, updatedAt: new Date() });
  }

  async hasAny(): Promise<boolean> {
    return (await this.orm.count({ take: 1 })) > 0;
  }

  private toDomain(row: MailboxOrmEntity): Mailbox {
    return new Mailbox(
      row.id,
      row.fromAddress,
      row.fromName,
      row.replyTo,
      row.smtpHost,
      row.smtpPort,
      row.smtpSecure,
      row.smtpUser,
      row.credentialsRef,
      row.isAccount,
      row.lastTestAt,
      row.lastTestError,
      row.createdAt,
      row.updatedAt
    );
  }
}
