/**
 * Connection default mailbox (#4472)
 *
 * A connection's default buyer mailbox lives in `config.buyerEmails.mailboxId`.
 * The server validates `buyerEmails` as a whole and requires `enabled` whenever
 * the object is present, so a write keeps every key already there and starts a
 * missing object as switched off with no templates.
 *
 * @module apps/web/src/features/mailboxes/lib
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The connection's default mailbox id, or null when it has none. */
export function readConnectionMailboxId(config: Record<string, unknown>): string | null {
  const raw = config.buyerEmails;
  return isRecord(raw) && typeof raw.mailboxId === 'string' && raw.mailboxId.length > 0 ? raw.mailboxId : null;
}

/** The config with the default mailbox set (or cleared with null); every other key untouched. */
export function withConnectionMailbox(
  config: Record<string, unknown>,
  mailboxId: string | null,
): Record<string, unknown> {
  const current = isRecord(config.buyerEmails) ? config.buyerEmails : { enabled: false, templates: {} };
  const next: Record<string, unknown> = { ...current };
  if (mailboxId === null) delete next.mailboxId;
  else next.mailboxId = mailboxId;
  return { ...config, buyerEmails: next };
}

/** The ready-made names an extra address may carry; anything else is the operator's own. */
export const ADDRESS_LABELS = ['orders', 'shipping', 'accounting', 'returns'] as const;
export type AddressLabelKey = (typeof ADDRESS_LABELS)[number];

/** One more address a connection sends from: a mailbox and what it is for. */
export interface ConnectionAddress {
  mailboxId: string;
  label: string;
}

/** The connection's extra addresses, the server's own reading (`readBuyerEmailsAddresses`). */
export function readConnectionAddresses(config: Record<string, unknown>): ConnectionAddress[] {
  const raw = config.buyerEmails;
  if (!isRecord(raw) || !Array.isArray(raw.addresses)) return [];
  const fallback = readConnectionMailboxId(config);
  const seen = new Set<string>(fallback ? [fallback] : []);
  const out: ConnectionAddress[] = [];
  for (const entry of raw.addresses as unknown[]) {
    if (!isRecord(entry)) continue;
    const { mailboxId, label } = entry;
    if (typeof mailboxId !== 'string' || mailboxId === '' || seen.has(mailboxId)) continue;
    if (typeof label !== 'string' || label.trim() === '') continue;
    seen.add(mailboxId);
    out.push({ mailboxId, label: label.trim() });
  }
  return out;
}

/** The config with the default and the extra addresses replaced; every other key untouched. */
export function withConnectionAddresses(
  config: Record<string, unknown>,
  mailboxId: string | null,
  addresses: readonly ConnectionAddress[],
): Record<string, unknown> {
  const withDefault = withConnectionMailbox(config, mailboxId);
  const current = withDefault.buyerEmails as Record<string, unknown>;
  const next: Record<string, unknown> = { ...current };
  const kept = addresses.filter((a) => a.mailboxId !== mailboxId && a.label.trim() !== '');
  if (kept.length === 0) delete next.addresses;
  else next.addresses = kept.map((a) => ({ mailboxId: a.mailboxId, label: a.label.trim() }));
  return { ...withDefault, buyerEmails: next };
}

interface SendingConnection {
  status: string;
  enabledCapabilities: readonly string[];
  config: Record<string, unknown>;
}

/** A connection orders come from, so one whose buyers can be emailed. */
export function takesOrders(connection: Pick<SendingConnection, 'status' | 'enabledCapabilities'>): boolean {
  return connection.status !== 'archived' && connection.enabledCapabilities.includes('OrderSource');
}

/**
 * Connections that send buyer emails but have no default mailbox (or one that
 * no longer exists). Their buyers only get email from a rule that picked a
 * mailbox itself, which the settings tile warns about.
 */
export function connectionsMissingMailbox<T extends SendingConnection>(
  connections: readonly T[],
  mailboxIds: ReadonlySet<string>,
): T[] {
  return connections.filter((connection) => {
    // #4472: every order-taking connection may send buyer emails, so each needs a mailbox.
    if (!takesOrders(connection)) return false;
    const id = readConnectionMailboxId(connection.config);
    return id === null || !mailboxIds.has(id);
  });
}
