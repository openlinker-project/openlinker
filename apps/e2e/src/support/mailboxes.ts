/**
 * Mailboxes E2E helpers (#4472)
 *
 * The test send goes to the signed-in user's own address, so the admin needs
 * one; and every step can drop a screenshot into `E2E_SHOTS_DIR` for the
 * review artifact.
 *
 * @module support
 */
import path from 'node:path';
import pg from 'pg';
import type { Page } from '@playwright/test';
import { resolveEnv } from '../config/env';
import { assertSeedableDatabase } from './assert-seedable-database';

/** Give a user an email address when it has none; returns the address it now has. */
export async function ensureUserEmail(username: string, email: string): Promise<string> {
  assertSeedableDatabase('ensureUserEmail');
  const client = new pg.Client({ connectionString: resolveEnv().databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ email: string }>(
      `UPDATE users SET email = COALESCE(email, $2) WHERE username = $1 RETURNING email`,
      [username, email]
    );
    return result.rows[0]?.email ?? email;
  } finally {
    await client.end();
  }
}

/** Save a full-page screenshot as `<dir>/<name>.png` when `E2E_SHOTS_DIR` is set. */
export async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR?.trim();
  if (!dir) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: false });
}

/**
 * Ask for a password reset for `email` and return the address it was sent
 * from, read back from Mailpit (`E2E_MAILPIT_URL`, its web/API origin). This is
 * the account-email path: it names no mailbox, so it must leave through the one
 * chosen for OpenLinker account emails.
 */
export async function passwordResetSender(email: string): Promise<string> {
  const mailpit = process.env.E2E_MAILPIT_URL?.trim().replace(/\/+$/, '');
  if (!mailpit) throw new Error('E2E_MAILPIT_URL is not set (the Mailpit web origin, e.g. http://127.0.0.1:8025)');
  await fetch(`${mailpit}/api/v1/messages`, { method: 'DELETE' });
  const reset = await fetch(`${resolveEnv().apiUrl}/v1/auth/forgot-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!reset.ok) throw new Error(`forgot-password answered ${String(reset.status)}`);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const list = (await (await fetch(`${mailpit}/api/v1/messages`)).json()) as {
      messages: { From: { Address: string }; To: { Address: string }[]; Subject: string }[];
    };
    const sent = list.messages.find((m) => m.To.some((to) => to.Address === email));
    if (sent) return sent.From.Address;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`no password-reset email reached ${email} in Mailpit`);
}

/**
 * The newest message Mailpit holds for `to`, with its sender and both bodies
 * (#4472): lets a spec check which mailbox an email left from and that a
 * formatted email carries an HTML part.
 */
export async function latestMailTo(
  to: string,
): Promise<{ from: string; subject: string; html: string; text: string }> {
  const mailpit = process.env.E2E_MAILPIT_URL?.trim().replace(/\/+$/, '');
  if (!mailpit) throw new Error('E2E_MAILPIT_URL is not set (the Mailpit web origin, e.g. http://127.0.0.1:8025)');
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const list = (await (await fetch(`${mailpit}/api/v1/messages`)).json()) as {
      messages: { ID: string; To: { Address: string }[] }[];
    };
    const hit = list.messages.find((m) => m.To.some((r) => r.Address === to));
    if (hit) {
      const message = (await (await fetch(`${mailpit}/api/v1/message/${hit.ID}`)).json()) as {
        From: { Address: string };
        Subject: string;
        HTML: string;
        Text: string;
      };
      return { from: message.From.Address, subject: message.Subject, html: message.HTML, text: message.Text };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`no email reached ${to} in Mailpit`);
}
