/**
 * #4472: buyer emails are switched on and off only in their automation rule.
 *
 * Until now a buyer email went out only when three switches agreed: the rule was
 * active, the connection's `config.buyerEmails.enabled` was true, and the
 * template's own `enabled` flag was true. The gate no longer reads the two
 * connection switches, so this migration moves them onto the rule, where the
 * editor shows them: for every rule step that sends a buyer email, each
 * order-taking connection whose switches said "off" for that template gets
 * `senders[connection] = 'none'`. Nothing that was not sent before is sent
 * after. A sender the rule already names for a connection is kept.
 *
 * `config.buyerEmails` is left in place (its `mailboxId` is still read); the
 * per-template `replyTo` is no longer read: the mailbox's own reply-to applies.
 *
 * `down()` removes the `'none'` entries for exactly the connections whose
 * switches still say "off", which is the set `up()` wrote unless an operator
 * has since edited the rule.
 *
 * The definition-hash canonicalisation is COPIED (see 1967447200000).
 */
import { createHash } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';

const NO_MAILBOX = 'none';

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

interface RuleRow {
  id: string;
  trigger: string;
  triggerConfig: unknown;
  conditions: Array<{ field: string }>;
  actions: unknown[];
}

/** True when the connection's old switches did NOT send this template. */
function wasOff(config: unknown, template: string): boolean {
  const raw = isRecord(config) ? config.buyerEmails : undefined;
  if (!isRecord(raw) || raw.enabled !== true) return true;
  const templates = isRecord(raw.templates) ? raw.templates : {};
  const entry = templates[template];
  return !isRecord(entry) || entry.enabled !== true;
}

export class MoveBuyerEmailSwitchesIntoRules1967447300000 implements MigrationInterface {
  name = 'MoveBuyerEmailSwitchesIntoRules1967447300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.rewrite(queryRunner, (senders, offIds) => {
      const next = { ...senders };
      for (const id of offIds) if (next[id] === undefined) next[id] = NO_MAILBOX;
      return next;
    });
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.rewrite(queryRunner, (senders, offIds) => {
      const next = { ...senders };
      for (const id of offIds) if (next[id] === NO_MAILBOX) delete next[id];
      return next;
    });
  }

  private async rewrite(
    queryRunner: QueryRunner,
    apply: (senders: Record<string, string>, offIds: string[]) => Record<string, string>
  ): Promise<void> {
    const connections = (await queryRunner.query(
      `SELECT "id", "config" FROM "connections" WHERE "enabledCapabilities" ? 'OrderSource'`
    )) as Array<{ id: string; config: unknown }>;
    const rules = (await queryRunner.query(
      `SELECT "id", "trigger", "triggerConfig", "conditions", "actions" FROM "automation_rules"`
    )) as RuleRow[];
    for (const rule of rules) {
      let changed = false;
      const actions = rule.actions.map((action) => {
        if (!isRecord(action) || action.action !== 'send-email') return action;
        const template = action.buyerEmailTemplate;
        if (typeof template !== 'string') return action;
        const before = isRecord(action.senders) ? (action.senders as Record<string, string>) : {};
        const offIds = connections.filter((c) => wasOff(c.config, template)).map((c) => c.id);
        const after = apply(before, offIds);
        if (JSON.stringify(withSortedKeys(after)) === JSON.stringify(withSortedKeys(before))) return action;
        changed = true;
        const rest: Record<string, unknown> = { ...action };
        delete rest.senders;
        return Object.keys(after).length > 0 ? { ...rest, senders: after } : rest;
      });
      if (!changed) continue;
      await queryRunner.query(
        `UPDATE "automation_rules" SET "actions" = $2::jsonb, "definitionHash" = $3 WHERE "id" = $1`,
        [rule.id, JSON.stringify(actions), definitionHash({ ...rule, actions })]
      );
    }
  }
}
