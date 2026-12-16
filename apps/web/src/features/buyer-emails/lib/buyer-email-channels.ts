/**
 * Buyer Email Channels (#4472)
 *
 * What a buyer email does on each sales channel, read off the rule's
 * per-connection `senders` and the connection's default mailbox: it sends from
 * a mailbox, it is switched off, or it has no address to send from. The same
 * order the server applies (`resolveBuyerEmailMailbox`): the rule's pick, else
 * the connection default, else nothing. The editor's Channels tab renders
 * exactly this, so nothing has to be worked out from layered settings.
 *
 * @module apps/web/src/features/buyer-emails/lib
 */
import { NO_MAILBOX } from '../../mailboxes/api/mailboxes.types';
import { MARKETPLACE_BUYER_EMAIL_TEMPLATES, type BuyerEmailTemplate } from '../api/buyer-emails.types';

/** A sales channel as the editor needs it. */
export interface EmailChannel {
  id: string;
  name: string;
  marketplace: boolean;
  /** The connection's default mailbox id, or null when it has none. */
  defaultMailboxId: string | null;
}

export interface EmailSender {
  id: string;
  fromAddress: string;
  fromName: string;
}

export type ChannelOutcome =
  | { kind: 'sends'; mailbox: EmailSender; isDefault: boolean }
  | { kind: 'off' }
  | { kind: 'no-address' };

export type ChannelOutcomeKind = ChannelOutcome['kind'];

export function outcomeOf(
  channel: EmailChannel,
  pick: string | undefined,
  mailboxes: readonly EmailSender[],
): ChannelOutcome {
  if (pick === NO_MAILBOX) return { kind: 'off' };
  const id = pick || channel.defaultMailboxId;
  // A stale id (a deleted mailbox) sends nothing on the server, so it reads as no address here.
  const mailbox = id ? mailboxes.find((m) => m.id === id) : undefined;
  return mailbox
    ? { kind: 'sends', mailbox, isDefault: !pick || pick === channel.defaultMailboxId }
    : { kind: 'no-address' };
}

/** A marketplace never sends the shop's own order confirmation, so it is not listed for it. */
export function channelsFor(
  channels: readonly EmailChannel[],
  template: BuyerEmailTemplate,
): { listed: EmailChannel[]; marketplaceCount: number } {
  if (MARKETPLACE_BUYER_EMAIL_TEMPLATES.includes(template)) {
    return { listed: [...channels], marketplaceCount: 0 };
  }
  const listed = channels.filter((c) => !c.marketplace);
  return { listed, marketplaceCount: channels.length - listed.length };
}

export function countOutcomes(
  channels: readonly EmailChannel[],
  senders: Readonly<Record<string, string>>,
  mailboxes: readonly EmailSender[],
): Record<ChannelOutcomeKind, number> {
  const counts: Record<ChannelOutcomeKind, number> = { sends: 0, off: 0, 'no-address': 0 };
  for (const channel of channels) counts[outcomeOf(channel, senders[channel.id], mailboxes).kind] += 1;
  return counts;
}

/**
 * Set one channel's sender. Picking the channel's own default removes the key,
 * so a later change of the default still applies to this email.
 */
export function withSender(
  senders: Readonly<Record<string, string>>,
  channel: EmailChannel,
  value: string | undefined,
): Record<string, string> {
  const next = { ...senders };
  if (value === undefined || value === '' || value === channel.defaultMailboxId) delete next[channel.id];
  else next[channel.id] = value;
  return next;
}

/** A stored plain-text body opens in the formatted editor as paragraphs. */
export function textToEditorHtml(text: string): string {
  const escape = (s: string): string =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escape(paragraph).split('\n').join('<br>')}</p>`)
    .join('');
}
