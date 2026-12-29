/**
 * Buyer Emails Config
 *
 * Per-connection opt-in for transactional emails sent to the buyer (#3554, epic
 * #3510 D6). Read from `Connection.config.buyerEmails` (JSONB, no schema change)
 * and OFF by default: an absent or unreadable key means no buyer email is ever
 * sent for the connection, so an upgrade sends nothing new.
 *
 * Pure helpers (no I/O), the `readStockSafetyBuffer` config-coercion precedent.
 * The template vocabulary is closed and carries no marketing member, so "no
 * marketing email" is structural rather than a runtime check.
 *
 * @module libs/core/src/identifier-mapping/domain/types
 */
import type { ConnectionConfig } from './connection.types';

export const BUYER_EMAILS_CONFIG_KEY = 'buyerEmails';

export const BuyerEmailTemplateValues = [
  'order-confirmed',
  'shipped',
  'document-issued',
  'return-received',
] as const;
export type BuyerEmailTemplate = (typeof BuyerEmailTemplateValues)[number];

/** Templates a marketplace connection may enable; order confirmation is the shop's own. */
export const MarketplaceBuyerEmailTemplateValues = [
  'shipped',
  'document-issued',
  'return-received',
] as const satisfies readonly BuyerEmailTemplate[];

/** Which side of a sale a connection is, for the buyer-email channel rule. */
export type BuyerEmailChannelKind = 'marketplace' | 'shop';

/**
 * Read from capabilities, never `platformType`: a connection that sells through
 * `OfferManager` without being a `ProductMaster` is a marketplace (a shop such as
 * WooCommerce carries both). The one rule both the send gate and the connection
 * write validation apply, so they cannot disagree about a connection.
 */
export function buyerEmailChannelKindOf(capabilities: readonly string[]): BuyerEmailChannelKind {
  return capabilities.includes('OfferManager') && !capabilities.includes('ProductMaster')
    ? 'marketplace'
    : 'shop';
}

export interface BuyerEmailTemplateConfig {
  enabled: boolean;
  replyTo?: string;
}

export interface BuyerEmailsConfig {
  enabled: boolean;
  /** The connection's default mailbox (#4472). Absent = none. */
  mailboxId?: string;
  templates: Partial<Record<BuyerEmailTemplate, BuyerEmailTemplateConfig>>;
}

export function isBuyerEmailTemplate(value: unknown): value is BuyerEmailTemplate {
  return (
    typeof value === 'string' && (BuyerEmailTemplateValues as readonly string[]).includes(value)
  );
}

/** A single bare address: no whitespace, no CR/LF, no list or display-name syntax (header injection). */
export function isSingleEmailAddress(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The sender configured for one template, whether or not the connection or the
 * template is switched on: a test send previews a template BEFORE it is enabled
 * (#3555). Malformed addresses are dropped, as in {@link readBuyerEmailsConfig}.
 */
export function readBuyerEmailTemplateSender(
  config: ConnectionConfig | null | undefined,
  templateKey: BuyerEmailTemplate
): { replyTo?: string } {
  const raw = config?.[BUYER_EMAILS_CONFIG_KEY];
  const template = isRecord(raw) && isRecord(raw.templates) ? raw.templates[templateKey] : undefined;
  if (!isRecord(template)) return {};
  return isSingleEmailAddress(template.replyTo) ? { replyTo: template.replyTo } : {};
}

/**
 * Coerce `config.buyerEmails` defensively. Anything but an explicit
 * `enabled: true` reads as off; an unknown template key or a malformed sender
 * is dropped rather than honoured.
 */
export function readBuyerEmailsConfig(
  config: ConnectionConfig | null | undefined
): BuyerEmailsConfig {
  const off: BuyerEmailsConfig = { enabled: false, templates: {} };
  const raw = config?.[BUYER_EMAILS_CONFIG_KEY];
  if (!isRecord(raw) || raw.enabled !== true) {
    return off;
  }
  const templates: BuyerEmailsConfig['templates'] = {};
  if (isRecord(raw.templates)) {
    for (const [key, value] of Object.entries(raw.templates)) {
      if (!isBuyerEmailTemplate(key) || !isRecord(value)) {
        continue;
      }
      templates[key] = {
        enabled: value.enabled === true,
        ...(isSingleEmailAddress(value.replyTo) ? { replyTo: value.replyTo } : {}),
      };
    }
  }
  const mailboxId = readBuyerEmailsDefaultMailbox(config);
  return { enabled: true, templates, ...(mailboxId ? { mailboxId } : {}) };
}

/**
 * The connection's default mailbox for buyer emails (#4472), read whether or
 * not buyer emails are switched on, since a manual document email uses it too.
 */
export function readBuyerEmailsDefaultMailbox(
  config: ConnectionConfig | null | undefined
): string | null {
  const raw = config?.[BUYER_EMAILS_CONFIG_KEY];
  return isRecord(raw) && typeof raw.mailboxId === 'string' && raw.mailboxId.length > 0
    ? raw.mailboxId
    : null;
}

/**
 * The ready-made names for a connection's extra sender addresses (#4472). An
 * address may also carry the operator's own name; nobody can guess every shop's
 * needs, so these are suggestions, not a closed list.
 */
export const BuyerEmailAddressLabelValues = ['orders', 'shipping', 'accounting', 'returns'] as const;
export type BuyerEmailAddressLabel = (typeof BuyerEmailAddressLabelValues)[number];

/** Longest own name an address may carry. */
export const BUYER_EMAIL_ADDRESS_LABEL_MAX = 40;
/** Most addresses one connection may list, besides its default. */
export const BUYER_EMAIL_ADDRESSES_MAX = 20;

/** One more address a connection sends from (#4472): a mailbox and what it is for. */
export interface BuyerEmailAddress {
  mailboxId: string;
  /** A {@link BuyerEmailAddressLabel} key, or the operator's own name. */
  label: string;
}

/**
 * The connection's extra sender addresses (#4472), read whether or not buyer
 * emails are switched on. A malformed or duplicate entry is dropped, and the
 * default mailbox is never repeated here.
 */
export function readBuyerEmailsAddresses(
  config: ConnectionConfig | null | undefined
): BuyerEmailAddress[] {
  const raw = config?.[BUYER_EMAILS_CONFIG_KEY];
  if (!isRecord(raw) || !Array.isArray(raw.addresses)) return [];
  const seen = new Set<string>();
  const fallback = readBuyerEmailsDefaultMailbox(config);
  if (fallback) seen.add(fallback);
  const addresses: BuyerEmailAddress[] = [];
  for (const entry of raw.addresses as unknown[]) {
    if (!isRecord(entry)) continue;
    const { mailboxId, label } = entry;
    if (typeof mailboxId !== 'string' || mailboxId.length === 0 || seen.has(mailboxId)) continue;
    if (typeof label !== 'string' || label.trim().length === 0) continue;
    seen.add(mailboxId);
    addresses.push({ mailboxId, label: label.trim().slice(0, BUYER_EMAIL_ADDRESS_LABEL_MAX) });
  }
  return addresses.slice(0, BUYER_EMAIL_ADDRESSES_MAX);
}

/** A rule's sender value meaning "do not send for this connection" (#4472). */
export const NO_MAILBOX = 'none';

/** Per-connection sender a `send-email` rule step picked: mailbox id or {@link NO_MAILBOX}. */
export type BuyerEmailSenders = Readonly<Record<string, string>>;

export type BuyerEmailMailboxResolution =
  | { kind: 'mailbox'; mailboxId: string }
  /** The rule chose "No mailbox" for this connection. */
  | { kind: 'off' }
  /** Neither the rule nor the connection names a mailbox. */
  | { kind: 'missing' };

/**
 * Which mailbox sends a buyer email (#4472): the rule's pick for the order's
 * connection, else the connection's default, else none. Never guesses.
 */
export function resolveBuyerEmailMailbox(input: {
  senders: BuyerEmailSenders | undefined;
  connectionId: string;
  connectionConfig: ConnectionConfig | null | undefined;
}): BuyerEmailMailboxResolution {
  const picked = input.senders?.[input.connectionId];
  if (picked === NO_MAILBOX) return { kind: 'off' };
  if (typeof picked === 'string' && picked.length > 0) return { kind: 'mailbox', mailboxId: picked };
  const fallback = readBuyerEmailsDefaultMailbox(input.connectionConfig);
  return fallback ? { kind: 'mailbox', mailboxId: fallback } : { kind: 'missing' };
}
