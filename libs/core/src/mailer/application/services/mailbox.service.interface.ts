/**
 * Mailbox Service Interface
 *
 * @module mailer/application/services
 */
import type {
  MailboxInput,
  MailboxPatch,
  MailboxView,
  ResolvedMailboxTransport,
} from '../../domain/types/mailbox.types';

export interface IMailboxService {
  list(): Promise<MailboxView[]>;
  get(id: string): Promise<MailboxView>;
  create(input: MailboxInput, password: string, actorUserId?: string): Promise<MailboxView>;
  /** `password` undefined keeps the stored one. */
  update(id: string, patch: MailboxPatch, password?: string, actorUserId?: string): Promise<MailboxView>;
  /** Callers check usage first; this only removes the row and its password. */
  delete(id: string, actorUserId?: string): Promise<void>;
  setAccountMailbox(id: string | null, actorUserId?: string): Promise<void>;
  recordTest(id: string, error: string | null): Promise<void>;
  /** Null when the id names no mailbox. */
  resolveTransport(id: string): Promise<ResolvedMailboxTransport | null>;
  /** The mailbox chosen for account emails, or null. */
  resolveAccountTransport(): Promise<ResolvedMailboxTransport | null>;
  /** True once any mailbox exists. */
  hasAny(): Promise<boolean>;
}
