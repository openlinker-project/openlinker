/**
 * Mailbox Providers (#4472)
 *
 * Adding a mailbox starts from where it lives: for the three common providers
 * the server and port are known, so the operator types only the address and
 * the password. Editing an existing mailbox infers the provider back from its
 * host, so the panel opens on the same choice it was saved with.
 *
 * @module apps/web/src/features/mailboxes/lib
 */
import type { MailboxView } from '../api/mailboxes.types';

export const MAILBOX_PROVIDER_VALUES = ['gmail', 'microsoft', 'ovh', 'other'] as const;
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
  microsoft: { host: 'smtp.office365.com', port: 587, secure: false, appPassword: true },
  ovh: { host: 'ssl0.ovh.net', port: 465, secure: true, appPassword: false },
};

export function presetOf(provider: MailboxProvider): MailboxProviderPreset | null {
  return provider === 'other' ? null : MAILBOX_PROVIDER_PRESETS[provider];
}

/** The provider a saved host belongs to; any host not a preset reads as "other server". */
export function inferMailboxProvider(host: string): MailboxProvider {
  const normalized = host.trim().toLowerCase();
  for (const provider of ['gmail', 'microsoft', 'ovh'] as const) {
    if (MAILBOX_PROVIDER_PRESETS[provider].host === normalized) return provider;
  }
  return 'other';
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
