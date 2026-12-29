/**
 * Email Channels (#4472)
 *
 * What a buyer email does on each sales channel, read off the rule's
 * per-connection `senders` and the connection's default mailbox: it sends from
 * a mailbox, it is switched off, or it has no address to send from. The same
 * order the server applies (`resolveBuyerEmailMailbox`): the rule's pick, else
 * the connection default, else nothing. The editor's Channels tab renders
 * exactly this, so nothing has to be worked out from layered settings.
 *
 * @module apps/web/src/features/automation/lib
 */
import { NO_MAILBOX } from '../../mailboxes/api/mailboxes.types';

/** A sales channel as the editor needs it. */
export interface EmailChannel {
  id: string;
  name: string;
  marketplace: boolean;
  /** The connection's default mailbox id, or null when it has none. */
  defaultMailboxId: string | null;
  /** The connection's other addresses, each a mailbox and what it is for (#4472). */
  addresses: readonly { mailboxId: string; label: string }[];
}

/**
 * The addresses a channel row offers (#4472): the channel's default, then its
 * other addresses, then the rule's current pick if it is none of those (an older
 * rule may name a mailbox the channel no longer lists). Never every mailbox:
 * another shop's address is not this channel's to send from.
 */
export function channelSenderOptions(
  channel: EmailChannel,
  pick: string | undefined,
  mailboxes: readonly EmailSender[],
): { mailbox: EmailSender; label: string | null; isDefault: boolean }[] {
  const byId = new Map(mailboxes.map((m) => [m.id, m]));
  const out: { mailbox: EmailSender; label: string | null; isDefault: boolean }[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined, label: string | null, isDefault: boolean): void => {
    const mailbox = id ? byId.get(id) : undefined;
    if (!mailbox || seen.has(mailbox.id)) return;
    seen.add(mailbox.id);
    out.push({ mailbox, label, isDefault });
  };
  add(channel.defaultMailboxId, null, true);
  for (const address of channel.addresses) add(address.mailboxId, address.label, false);
  if (pick !== NO_MAILBOX) add(pick, null, false);
  return out;
}

/**
 * Set every channel that lists an address under this name to send from it
 * (#4472); a channel without one keeps what it had, and is counted.
 */
export function withSenderByLabel(
  senders: Readonly<Record<string, string>>,
  channels: readonly EmailChannel[],
  label: string,
): { senders: Record<string, string>; missing: number } {
  let next: Record<string, string> = { ...senders };
  let missing = 0;
  for (const channel of channels) {
    const address = channel.addresses.find((a) => a.label === label);
    if (address) next = withSender(next, channel, address.mailboxId);
    else missing += 1;
  }
  return { senders: next, missing };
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

/**
 * The channels an email is listed on. `marketplaceAllowed: false` (the shop's own
 * order confirmation) leaves marketplaces out, since they send it themselves.
 */
export function channelsFor(
  channels: readonly EmailChannel[],
  marketplaceAllowed: boolean,
): { listed: EmailChannel[]; marketplaceCount: number } {
  if (marketplaceAllowed) return { listed: [...channels], marketplaceCount: 0 };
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
