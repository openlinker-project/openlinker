/**
 * Mailbox Repository Port
 *
 * Persistence contract for the mailbox list (#4472).
 *
 * @module mailer/domain/ports
 */
import type { Mailbox } from '../entities/mailbox.entity';
import type { MailboxInput, MailboxPatch } from '../types/mailbox.types';

export interface MailboxRepositoryPort {
  list(): Promise<Mailbox[]>;
  findById(id: string): Promise<Mailbox | null>;
  findAccount(): Promise<Mailbox | null>;
  create(id: string, input: MailboxInput, credentialsRef: string): Promise<Mailbox>;
  update(id: string, patch: MailboxPatch): Promise<Mailbox | null>;
  delete(id: string): Promise<boolean>;
  /** Marks one mailbox (or none) as the sender of account emails. */
  setAccount(id: string | null): Promise<void>;
  recordTest(id: string, at: Date, error: string | null): Promise<void>;
  /** Points the mailbox at another password; a migrated mailbox leaves the shared legacy ref this way. */
  setCredentialsRef(id: string, credentialsRef: string): Promise<void>;
  /** True once any mailbox exists, which retires the legacy "Mail" settings fallback. */
  hasAny(): Promise<boolean>;
}
