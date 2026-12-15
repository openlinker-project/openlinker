/**
 * Mailbox Providers (#4472)
 *
 * Adding a mailbox starts from where it lives. Gmail is the one preset: its
 * server and port are checked, so the operator types only the address and the
 * app password. Anything else is "another server", typed in by hand - a preset
 * we had not verified would fill in a server the operator then trusts. Editing an existing mailbox infers the provider back from its
 * host, so the panel opens on the same choice it was saved with.
 *
 * @module apps/web/src/features/mailboxes/lib
 */
import type { MailboxView } from '../api/mailboxes.types';

export const MAILBOX_PROVIDER_VALUES = ['gmail', 'other'] as const;
export type MailboxProvider = (typeof MAILBOX_PROVIDER_VALUES)[number];

export interface MailboxProviderPreset {
  host: string;
  port: number;
  secure: boolean;
  /** The provider refuses the account password over SMTP; an app password is needed. */
  appPassword: boolean;
}

export const MAILBOX_PROVIDER_PRESETS: Record<Exclude<MailboxProvider, 'other'>, MailboxProviderPreset> = {
  gmail: { host: 'smtp.gmail.com', port: 587, secure: false, appPassword: true },
};

export function presetOf(provider: MailboxProvider): MailboxProviderPreset | null {
  return provider === 'other' ? null : MAILBOX_PROVIDER_PRESETS[provider];
}

/** The provider a saved host belongs to; any host not a preset reads as "other server". */
export function inferMailboxProvider(host: string): MailboxProvider {
  const normalized = host.trim().toLowerCase();
  return MAILBOX_PROVIDER_PRESETS.gmail.host === normalized ? 'gmail' : 'other';
}

/** Port 465 speaks TLS from the first byte; anything else starts plain and upgrades. */
export function isImplicitTlsPort(port: number): boolean {
  return port === 465;
}

/** "Gmail" for a Gmail host, otherwise "host, port N" (the server part of a list row). */
export function describeMailboxServer(
  mailbox: Pick<MailboxView, 'smtpHost' | 'smtpPort'>,
  portWord: string,
): string {
  if (inferMailboxProvider(mailbox.smtpHost) === 'gmail') return 'Gmail';
  return `${mailbox.smtpHost}, ${portWord} ${String(mailbox.smtpPort)}`;
}

/**
 * The SMTP code when the server refused the login (534/535, e.g. "535 5.7.8"),
 * else null. A refused login is the one failure with a known remedy - the
 * password - so it gets its own sentence; any other error is shown verbatim.
 */
export function readLoginRefusalCode(error: string | null): string | null {
  if (error === null) return null;
  const text = error.trim();
  // At the start the bare reply code is enough; inside a sentence (nodemailer
  // says "Invalid login: 535-5.7.8 ...") only the code with its enhanced
  // status counts, so a port number like ":535" is never read as a refusal.
  const match =
    /^(53[45](?:[ -]\d\.\d{1,3}\.\d{1,3})?)\b/.exec(text) ??
    /\s(53[45][ -]\d\.\d{1,3}\.\d{1,3})\b/.exec(text);
  return match ? match[1] : null;
}
