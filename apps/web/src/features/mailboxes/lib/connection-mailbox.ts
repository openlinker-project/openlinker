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

/** True when buyer emails are switched on for the connection. */
export function areBuyerEmailsEnabled(config: Record<string, unknown>): boolean {
  return isRecord(config.buyerEmails) && config.buyerEmails.enabled === true;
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
    if (!takesOrders(connection) || !areBuyerEmailsEnabled(connection.config)) return false;
    const id = readConnectionMailboxId(connection.config);
    return id === null || !mailboxIds.has(id);
  });
}
