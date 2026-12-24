/**
 * #4472: one list of mailboxes OpenLinker sends from.
 *
 * Creates `mailboxes` and `buyer_email_deliveries.mailboxId`, then moves the
 * install onto the new model WITHOUT changing what it sends:
 *
 * - Today's "Mail" settings (the `mailer_settings` row, or the MAIL_* env vars
 *   when there is no row) become a mailbox, chosen for account emails. It keeps
 *   the old password ref, so the stored password (or MAIL_SMTP_PASSWORD) still
 *   applies. A console-only install has no SMTP server, so no mailbox is made.
 * - Every connection that takes orders (`OrderSource`) gets that mailbox
 *   written as its default, because before this change every buyer email and
 *   document email of such a connection went through it. Written explicitly:
 *   nothing relies on a fallback afterwards. A carrier or an invoicing
 *   connection sends nothing to buyers, so it is left alone.
 * - A buyer-email template that carried its own From gets a mailbox with that
 *   address (same server), set as that connection's sender in the seeded rule
 *   for that template; the template's `fromAddress` is removed.
 *
 * The `MAIL_*` env vars are read ONCE, by the process that runs this
 * migration. Run it with the same `MAIL_*` the API had, or the mailbox comes
 * out without a login (or is not made at all). Afterwards mailboxes are managed
 * under Settings -> Mailboxes; editing `MAIL_*` changes nothing except
 * `MAIL_SMTP_PASSWORD`, which a migrated mailbox still reads until it is given
 * a password of its own. A skipped backfill or an empty login is logged at WARN.
 *
 * `down()` puts each template's From back into the connection config (from the
 * rule senders and the connection's default mailbox), removes `mailboxId` and
 * the rule `senders`, then drops the table. What it cannot restore, because the
 * old model has one SMTP server: the server, login and password of any mailbox
 * other than the migrated one, and a mailbox's display name and reply-to.
 *
 * The definition-hash canonicalisation is COPIED from
 * `computeAutomationDefinitionHash` rather than imported, so this migration
 * keeps meaning what it meant when it ran.
 */
import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@openlinker/shared/logging';
import type { MigrationInterface, QueryRunner } from 'typeorm';

const logger = new Logger('CreateMailboxes1967447200000');
const LEGACY_CREDENTIALS_REF = 'mailer:smtp-password';
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

interface LegacyTransport {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
}

function withSortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withSortedKeys);
  if (typeof value !== 'object' || value === null) return value;
  const source = value as Record<string, unknown>;
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) ordered[key] = withSortedKeys(source[key]);
  return ordered;
}

function definitionHash(rule: {
  trigger: string;
  triggerConfig: unknown;
  conditions: Array<{ field: string }>;
  actions: unknown[];
}): string {
  const conditions = [...rule.conditions]
    .sort((a, b) => a.field.localeCompare(b.field))
    .map(withSortedKeys);
  const canonical = JSON.stringify({
    trigger: rule.trigger,
    triggerConfig: withSortedKeys(rule.triggerConfig),
    conditions,
    actions: rule.actions.map(withSortedKeys),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class CreateMailboxes1967447200000 implements MigrationInterface {
  name = 'CreateMailboxes1967447200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "mailboxes" (
        "id" uuid PRIMARY KEY,
        "from_address" text NOT NULL,
        "from_name" text NOT NULL,
        "reply_to" text,
        "smtp_host" text NOT NULL,
        "smtp_port" integer NOT NULL,
        "smtp_secure" boolean NOT NULL DEFAULT false,
        "smtp_user" text NOT NULL,
        "credentials_ref" text NOT NULL,
        "is_account" boolean NOT NULL DEFAULT false,
        "last_test_at" timestamptz,
        "last_test_error" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_mailboxes_account" ON "mailboxes" ("is_account") WHERE "is_account" = true`
    );
    await queryRunner.query(`ALTER TABLE "buyer_email_deliveries" ADD "mailboxId" uuid`);

    const legacy = await this.readLegacyTransport(queryRunner);
    if (legacy === null) {
      logger.warn(
        'No SMTP mail settings were found (mailer_settings row or MAIL_* env), so no mailbox was made. ' +
          'Buyer and account emails are not sent until a mailbox is added under Settings -> Mailboxes.'
      );
      return;
    }
    if (legacy.user === '') {
      logger.warn(
        'MAIL_SMTP_USER is not set in the process running this migration, so the migrated mailbox has no SMTP login. ' +
          'If your server needs one, set it under Settings -> Mailboxes.'
      );
    }

    const accountId = randomUUID();
    await this.insertMailbox(queryRunner, accountId, legacy, legacy.from, true);

    const perAddress = new Map<string, string>([[legacy.from.toLowerCase(), accountId]]);
    const connections = (await queryRunner.query(
      `SELECT "id", "config" FROM "connections" WHERE "enabledCapabilities" ? 'OrderSource'`
    )) as Array<{ id: string; config: unknown }>;
    const senders = new Map<string, Record<string, string>>();

    for (const connection of connections) {
      const config = isRecord(connection.config) ? { ...connection.config } : {};
      const buyerEmails: Record<string, unknown> = isRecord(config.buyerEmails)
        ? { ...config.buyerEmails }
        : { enabled: false, templates: {} };
      if (typeof buyerEmails.mailboxId !== 'string') buyerEmails.mailboxId = accountId;

      const templates = isRecord(buyerEmails.templates) ? { ...buyerEmails.templates } : {};
      for (const [templateKey, value] of Object.entries(templates)) {
        if (!isRecord(value) || value.fromAddress === undefined) continue;
        const { fromAddress, ...rest } = value;
        templates[templateKey] = rest;
        if (typeof fromAddress !== 'string' || !EMAIL.test(fromAddress)) continue;
        let mailboxId = perAddress.get(fromAddress.toLowerCase());
        if (!mailboxId) {
          mailboxId = randomUUID();
          await this.insertMailbox(queryRunner, mailboxId, legacy, fromAddress, false);
          perAddress.set(fromAddress.toLowerCase(), mailboxId);
        }
        if (mailboxId !== buyerEmails.mailboxId) {
          const forTemplate = senders.get(templateKey) ?? {};
          forTemplate[connection.id] = mailboxId;
          senders.set(templateKey, forTemplate);
        }
      }
      buyerEmails.templates = templates;
      config.buyerEmails = buyerEmails;
      await queryRunner.query(`UPDATE "connections" SET "config" = $2::jsonb WHERE "id" = $1`, [
        connection.id,
        JSON.stringify(config),
      ]);
    }

    if (senders.size > 0) await this.writeRuleSenders(queryRunner, senders);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const mailboxes = (await queryRunner.query(
      `SELECT "id", "from_address", "is_account" FROM "mailboxes"`
    )) as Array<{ id: string; from_address: string; is_account: boolean }>;
    const fromOf = new Map(mailboxes.map((m) => [m.id, m.from_address]));
    const accountFrom = mailboxes.find((m) => m.is_account)?.from_address;
    // connectionId -> templateKey -> From the template sent from.
    const restore = new Map<string, Map<string, string>>();
    const put = (connectionId: string, template: string, from: string | undefined): void => {
      if (!from || from === accountFrom) return;
      const forConnection = restore.get(connectionId) ?? new Map<string, string>();
      if (!forConnection.has(template)) forConnection.set(template, from);
      restore.set(connectionId, forConnection);
    };

    const rules = (await queryRunner.query(
      `SELECT "id", "trigger", "triggerConfig", "conditions", "actions" FROM "automation_rules"`
    )) as Array<{
      id: string;
      trigger: string;
      triggerConfig: unknown;
      conditions: Array<{ field: string }>;
      actions: unknown[];
    }>;
    for (const rule of rules) {
      let changed = false;
      const actions = rule.actions.map((action) => {
        if (!isRecord(action) || action.senders === undefined) return action;
        const { senders, ...rest } = action;
        changed = true;
        if (isRecord(senders) && typeof action.buyerEmailTemplate === 'string') {
          for (const [connectionId, mailboxId] of Object.entries(senders)) {
            if (typeof mailboxId === 'string') {
              put(connectionId, action.buyerEmailTemplate, fromOf.get(mailboxId));
            }
          }
        }
        return rest;
      });
      if (!changed) continue;
      await queryRunner.query(
        `UPDATE "automation_rules" SET "actions" = $2::jsonb, "definitionHash" = $3 WHERE "id" = $1`,
        [rule.id, JSON.stringify(actions), definitionHash({ ...rule, actions })]
      );
    }

    const connections = (await queryRunner.query(
      `SELECT "id", "config" FROM "connections" WHERE "config" ? 'buyerEmails'`
    )) as Array<{ id: string; config: unknown }>;
    for (const connection of connections) {
      if (!isRecord(connection.config) || !isRecord(connection.config.buyerEmails)) continue;
      const { mailboxId, ...buyerEmails } = connection.config.buyerEmails;
      const templates = isRecord(buyerEmails.templates) ? { ...buyerEmails.templates } : {};
      const defaultFrom = typeof mailboxId === 'string' ? fromOf.get(mailboxId) : undefined;
      for (const template of Object.keys(templates)) put(connection.id, template, defaultFrom);
      for (const [template, from] of restore.get(connection.id) ?? []) {
        const value = isRecord(templates[template]) ? templates[template] : {};
        templates[template] = { ...(value as Record<string, unknown>), fromAddress: from };
      }
      const config = { ...connection.config, buyerEmails: { ...buyerEmails, templates } };
      await queryRunner.query(`UPDATE "connections" SET "config" = $2::jsonb WHERE "id" = $1`, [
        connection.id,
        JSON.stringify(config),
      ]);
    }

    await queryRunner.query(`ALTER TABLE "buyer_email_deliveries" DROP COLUMN "mailboxId"`);
    await queryRunner.query(`DROP TABLE "mailboxes"`);
  }

  private async readLegacyTransport(queryRunner: QueryRunner): Promise<LegacyTransport | null> {
    const env = process.env;
    const envFrom = env.MAIL_FROM ?? 'no-reply@openlinker.local';
    const rows = (await queryRunner.query(
      `SELECT "transport", "smtp_host", "smtp_port", "smtp_secure", "from_address"
         FROM "mailer_settings" WHERE "id" = 'singleton'`
    )) as Array<{
      transport: string;
      smtp_host: string | null;
      smtp_port: number | null;
      smtp_secure: boolean;
      from_address: string | null;
    }>;
    const row = rows[0];
    // Mirrors MailerSettingsService: a row wins over env, the SMTP login is
    // always read from MAIL_SMTP_USER.
    if (row) {
      if (row.transport !== 'smtp' || !row.smtp_host) return null;
      return {
        host: row.smtp_host,
        port: row.smtp_port ?? 587,
        secure: row.smtp_secure,
        user: env.MAIL_SMTP_USER ?? '',
        from: row.from_address ?? 'no-reply@openlinker.local',
      };
    }
    const transport = (env.MAIL_TRANSPORT ?? '').toLowerCase();
    if (transport === 'console' || !env.MAIL_SMTP_HOST) return null;
    return {
      host: env.MAIL_SMTP_HOST,
      port: Number(env.MAIL_SMTP_PORT ?? 587),
      secure: env.MAIL_SMTP_SECURE === 'true',
      user: env.MAIL_SMTP_USER ?? '',
      from: envFrom,
    };
  }

  private async insertMailbox(
    queryRunner: QueryRunner,
    id: string,
    transport: LegacyTransport,
    fromAddress: string,
    isAccount: boolean
  ): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "mailboxes"
         ("id", "from_address", "from_name", "smtp_host", "smtp_port", "smtp_secure",
          "smtp_user", "credentials_ref", "is_account")
       VALUES ($1, $2, '', $3, $4, $5, $6, $7, $8)`,
      [
        id,
        fromAddress,
        transport.host,
        transport.port,
        transport.secure,
        transport.user,
        LEGACY_CREDENTIALS_REF,
        isAccount,
      ]
    );
  }

  /** Puts each template's per-connection mailbox on the rules that send that template. */
  private async writeRuleSenders(
    queryRunner: QueryRunner,
    senders: Map<string, Record<string, string>>
  ): Promise<void> {
    const rules = (await queryRunner.query(
      `SELECT "id", "trigger", "triggerConfig", "conditions", "actions" FROM "automation_rules"`
    )) as Array<{
      id: string;
      trigger: string;
      triggerConfig: unknown;
      conditions: Array<{ field: string }>;
      actions: unknown[];
    }>;
    for (const rule of rules) {
      let changed = false;
      const actions = rule.actions.map((action) => {
        if (!isRecord(action) || action.action !== 'send-email') return action;
        const template = action.buyerEmailTemplate;
        const picks = typeof template === 'string' ? senders.get(template) : undefined;
        if (!picks) return action;
        changed = true;
        const existing = isRecord(action.senders) ? action.senders : {};
        return { ...action, senders: { ...picks, ...existing } };
      });
      if (!changed) continue;
      await queryRunner.query(
        `UPDATE "automation_rules" SET "actions" = $2::jsonb, "definitionHash" = $3 WHERE "id" = $1`,
        [rule.id, JSON.stringify(actions), definitionHash({ ...rule, actions })]
      );
    }
  }
}
