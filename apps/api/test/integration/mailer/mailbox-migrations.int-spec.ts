/**
 * Mailbox migrations Integration Test (#4472)
 *
 * Runs the two #4472 migrations' `up()` (and the first one's `down()`) against
 * real Postgres on seeded pre-migration data:
 *
 * - `1967447200000` turns the old "Mail" settings into the account mailbox,
 *   writes it as every order-taking connection's default, moves a template's own
 *   From into a mailbox picked by the rule for that connection, and leaves a
 *   connection that takes no orders alone. `down()` puts that From back.
 * - `1967447300000` moves the old connection switches onto the rule's channel
 *   list: all on is left alone, some on gets a list, a named list keeps only the
 *   channels that were on, and a rule left with none is switched off.
 *
 * Each case runs inside one transaction that is rolled back, so the schema the
 * harness built is never changed.
 *
 * @module apps/api/test/integration/mailer
 */
import type { QueryRunner } from 'typeorm';
import { CreateMailboxes1967447200000 } from '../../../src/migrations/1967447200000-create-mailboxes';
import { MoveBuyerEmailSwitchesIntoRules1967447300000 } from '../../../src/migrations/1967447300000-move-buyer-email-switches-into-rules';
import { getTestHarness, resetTestHarness, teardownTestHarness, type IntegrationTestHarness } from '../setup';

interface Row {
  id: string;
  config: Record<string, unknown>;
}

describe('#4472 mailbox migrations (integration)', () => {
  let harness: IntegrationTestHarness;
  let qr: QueryRunner;
  const savedUser = process.env.MAIL_SMTP_USER;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  beforeEach(async () => {
    qr = harness.getDataSource().createQueryRunner();
    await qr.startTransaction();
  });

  afterEach(async () => {
    await qr.rollbackTransaction();
    await qr.release();
    process.env.MAIL_SMTP_USER = savedUser;
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function connection(name: string, capabilities: string[], config: unknown): Promise<string> {
    const rows = (await qr.query(
      `INSERT INTO "connections" ("platformType", "name", "status", "config", "credentialsRef", "adapterKey", "enabledCapabilities")
       VALUES ('prestashop', $1, 'active', $2::jsonb, 'db:test', 'prestashop.webservice.v1', $3::jsonb) RETURNING "id"`,
      [name, JSON.stringify(config), JSON.stringify(capabilities)]
    )) as Array<{ id: string }>;
    return rows[0]!.id;
  }

  async function rule(trigger: string, template: string, conditions: unknown[] = []): Promise<string> {
    const rows = (await qr.query(
      `INSERT INTO "automation_rules" ("name", "trigger", "conditions", "actions", "definitionHash", "isActive", "effectiveFrom")
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, true, '2026-01-01') RETURNING "id"`,
      [
        `Buyer email: ${template}`,
        trigger,
        JSON.stringify(conditions),
        JSON.stringify([
          { action: 'send-email', recipient: { kind: 'buyer' }, subject: 'S', body: 'B', buyerEmailTemplate: template },
        ]),
        `hash-${template}-${Math.random()}`,
      ]
    )) as Array<{ id: string }>;
    return rows[0]!.id;
  }

  const configOf = async (id: string): Promise<Record<string, unknown>> =>
    ((await qr.query(`SELECT "config" FROM "connections" WHERE "id" = $1`, [id])) as Row[])[0]!.config;
  const ruleOf = async (id: string): Promise<{ conditions: unknown[]; actions: Array<Record<string, unknown>>; isActive: boolean }> =>
    ((await qr.query(`SELECT "conditions", "actions", "isActive" FROM "automation_rules" WHERE "id" = $1`, [id])) as never[])[0]!;

  it('1967447200000 moves the old settings into mailboxes, and down() puts the From back', async () => {
    // The pre-migration shape: no mailboxes table yet.
    await qr.query(`DROP TABLE IF EXISTS "mailboxes"`);
    await qr.query(`ALTER TABLE "buyer_email_deliveries" DROP COLUMN IF EXISTS "mailboxId"`);
    await qr.query(`DELETE FROM "mailer_settings"`);
    await qr.query(
      `INSERT INTO "mailer_settings" ("id", "transport", "smtp_host", "smtp_port", "smtp_secure", "from_address")
       VALUES ('singleton', 'smtp', 'smtp.old.example', 587, false, 'shop@old.example')`
    );
    process.env.MAIL_SMTP_USER = 'old-user';
    const shop = await connection('Shop', ['OrderSource'], {
      buyerEmails: { enabled: true, templates: { shipped: { enabled: true, fromAddress: 'ship@old.example' } } },
    });
    const carrier = await connection('Carrier', ['ShippingProviderManager'], { note: 'kept' });
    const shipped = await rule('order.shipped', 'shipped');

    await new CreateMailboxes1967447200000().up(qr);

    const mailboxes = (await qr.query(
      `SELECT "id", "from_address", "smtp_host", "smtp_user", "credentials_ref", "is_account" FROM "mailboxes" ORDER BY "from_address"`
    )) as Array<{ id: string; from_address: string; smtp_host: string; smtp_user: string; credentials_ref: string; is_account: boolean }>;
    expect(mailboxes.map((m) => [m.from_address, m.is_account])).toEqual([
      ['ship@old.example', false],
      ['shop@old.example', true],
    ]);
    expect(mailboxes.every((m) => m.smtp_host === 'smtp.old.example' && m.smtp_user === 'old-user')).toBe(true);
    const account = mailboxes.find((m) => m.is_account)!;
    const shipMailbox = mailboxes.find((m) => !m.is_account)!;

    const shopConfig = (await configOf(shop)).buyerEmails as Record<string, unknown>;
    expect(shopConfig.mailboxId).toBe(account.id);
    expect(shopConfig.templates).toEqual({ shipped: { enabled: true } });
    expect(await configOf(carrier)).toEqual({ note: 'kept' });
    expect((await ruleOf(shipped)).actions[0]?.senders).toEqual({ [shop]: shipMailbox.id });

    await new CreateMailboxes1967447200000().down(qr);

    const restored = (await configOf(shop)).buyerEmails as Record<string, unknown>;
    expect(restored.mailboxId).toBeUndefined();
    expect(restored.templates).toEqual({ shipped: { enabled: true, fromAddress: 'ship@old.example' } });
    expect((await ruleOf(shipped)).actions[0]).not.toHaveProperty('senders');
    const table = (await qr.query(`SELECT to_regclass('public.mailboxes') AS t`)) as Array<{ t: string | null }>;
    expect(table[0]?.t).toBeNull();
  });

  it('1967447300000 moves the old switches onto the rule channel list without sending more', async () => {
    const on = { enabled: true, templates: { shipped: { enabled: true }, 'document-issued': { enabled: true } } };
    const off = { enabled: true, templates: { 'document-issued': { enabled: true } } };
    const a = await connection('A', ['OrderSource'], { buyerEmails: on });
    const b = await connection('B', ['OrderSource'], { buyerEmails: off });
    const allOn = await rule('order.document_issued', 'document-issued');
    const someOn = await rule('order.shipped', 'shipped');
    const named = await rule('order.received', 'order-confirmed', [
      { field: 'sourceConnection', op: 'in', value: [a, b] },
    ]);

    await new MoveBuyerEmailSwitchesIntoRules1967447300000().up(qr);

    expect((await ruleOf(allOn)).conditions).toEqual([]);
    expect((await ruleOf(someOn)).conditions).toEqual([{ field: 'sourceConnection', op: 'in', value: [a] }]);
    // Neither connection had `order-confirmed` on: the list cannot be empty, so the rule is switched off.
    const left = await ruleOf(named);
    expect(left.isActive).toBe(false);
    expect(left.conditions).toEqual([{ field: 'sourceConnection', op: 'in', value: [a, b] }]);
  });
});
