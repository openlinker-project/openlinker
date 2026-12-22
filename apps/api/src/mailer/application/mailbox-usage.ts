/**
 * Mailbox usage (#4472)
 *
 * What sends from a mailbox: account emails, connections whose default or extra
 * address it is,
 * and automation rules whose send-email step picks it for some connection.
 * Pure, so the list read and the delete guard cannot disagree.
 *
 * @module apps/api/src/mailer/application
 */
import type { AutomationRule } from '@openlinker/core/automation';
import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  readBuyerEmailsAddresses,
  readBuyerEmailsDefaultMailbox,
} from '@openlinker/core/identifier-mapping';

export interface MailboxUsage {
  account: boolean;
  connections: { id: string; name: string }[];
  rules: { id: string; name: string; trigger: string }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rulePicks(rule: Pick<AutomationRule, 'actions'>, mailboxId: string): boolean {
  return rule.actions.some(
    (action) =>
      action.action === 'send-email' &&
      isRecord(action.senders) &&
      Object.values(action.senders).includes(mailboxId)
  );
}

export function mailboxUsage(
  mailboxId: string,
  isAccount: boolean,
  connections: readonly Pick<Connection, 'id' | 'name' | 'config'>[],
  rules: readonly Pick<AutomationRule, 'id' | 'name' | 'trigger' | 'actions'>[]
): MailboxUsage {
  return {
    account: isAccount,
    connections: connections
      .filter(
        (c) =>
          readBuyerEmailsDefaultMailbox(c.config) === mailboxId ||
          readBuyerEmailsAddresses(c.config).some((a) => a.mailboxId === mailboxId)
      )
      .map((c) => ({ id: c.id, name: c.name })),
    rules: rules
      .filter((r) => rulePicks(r, mailboxId))
      .map((r) => ({ id: r.id, name: r.name, trigger: r.trigger })),
  };
}

export function isMailboxUsed(usage: MailboxUsage): boolean {
  return usage.account || usage.connections.length > 0 || usage.rules.length > 0;
}
