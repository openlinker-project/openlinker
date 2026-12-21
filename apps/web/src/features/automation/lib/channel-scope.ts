/**
 * A rule's channels (#4472)
 *
 * Which sales channels a rule acts on is part of the rule, not an "only if"
 * condition: no list means every channel, including ones added later; a list is
 * fixed. It is stored as the one `sourceConnection` condition (`in` a list; an
 * older rule may carry `eq` with one id).
 *
 * The buyer-email editor shows the list as a "Sends" switch per channel. That
 * table speaks in senders, where `'none'` is a channel switched off, so
 * {@link scopeAsOff} and {@link splitOff} translate between the two.
 *
 * @module apps/web/src/features/automation/lib
 */
import { NO_MAILBOX } from '../../mailboxes/api/mailboxes.types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The channels a rule's conditions name, or null for every channel. */
export function readChannelScope(conditions: readonly unknown[]): string[] | null {
  const c = conditions.find((x) => isRecord(x) && x.field === 'sourceConnection');
  if (!isRecord(c)) return null;
  if (Array.isArray(c.value)) return c.value.filter((id): id is string => typeof id === 'string' && id !== '');
  return typeof c.value === 'string' && c.value !== '' ? [c.value] : null;
}

/** The conditions with the channel list set (`null`: every channel). */
export function withChannelScope(conditions: readonly unknown[], scope: readonly string[] | null): unknown[] {
  const rest = conditions.filter((x) => !(isRecord(x) && x.field === 'sourceConnection'));
  return scope === null ? rest : [...rest, { field: 'sourceConnection', op: 'in', value: [...scope] }];
}

/** Senders as the channels table shows them: a channel outside the list is `'none'`. */
export function scopeAsOff(
  senders: Readonly<Record<string, string>>,
  scope: readonly string[] | null,
  channelIds: readonly string[],
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [id, pick] of Object.entries(senders)) if (pick !== NO_MAILBOX) next[id] = pick;
  if (scope !== null) for (const id of channelIds) if (!scope.includes(id)) next[id] = NO_MAILBOX;
  return next;
}

/**
 * The table's senders back to real senders and a channel list. `null` (every
 * channel, including ones added later) only when none is off AND the rule had
 * no list: a fixed list stays a fixed list, even when it names every channel
 * there is today (#4472).
 */
export function splitOff(
  senders: Readonly<Record<string, string>>,
  channelIds: readonly string[],
  hadList = false,
): { senders: Record<string, string>; scope: string[] | null } {
  const clean: Record<string, string> = {};
  for (const [id, pick] of Object.entries(senders)) if (pick !== NO_MAILBOX) clean[id] = pick;
  const off = channelIds.filter((id) => senders[id] === NO_MAILBOX);
  if (off.length === 0 && !hadList) return { senders: clean, scope: null };
  return { senders: clean, scope: channelIds.filter((id) => !off.includes(id)) };
}
