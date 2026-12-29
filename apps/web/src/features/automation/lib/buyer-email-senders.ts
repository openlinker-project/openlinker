/**
 * Buyer email senders of a rule (#4472)
 *
 * A send-email step addressed to the buyer picks a mailbox per connection in
 * `senders`: a mailbox id, `'none'` for "do not send for this connection", or
 * no key for "use the connection's default mailbox".
 *
 * @module apps/web/src/features/automation/lib
 */
import type { AutomationRule } from '../api/automation.types';

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Only string values survive: anything else would be a sender the server never wrote. */
export function readSenders(value: unknown): Record<string, string> {
  const raw = record(value);
  if (raw === null) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''),
  );
}

/** The merged per-connection senders of a rule's buyer email steps, or null when it emails no buyer. */
export function readBuyerEmailSenders(rule: Pick<AutomationRule, 'actions'>): Record<string, string> | null {
  let found = false;
  let senders: Record<string, string> = {};
  for (const action of rule.actions) {
    const step = record(action);
    if (step?.action !== 'send-email' || record(step.recipient)?.kind !== 'buyer') continue;
    found = true;
    senders = { ...senders, ...readSenders(step.senders) };
  }
  return found ? senders : null;
}
