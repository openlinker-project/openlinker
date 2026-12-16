/**
 * #4472: buyer emails are switched on and off only in their automation rule.
 *
 * Until now a buyer email went out only when three switches agreed: the rule was
 * active, the connection's `config.buyerEmails.enabled` was true, and the
 * template's own `enabled` flag was true. The gate no longer reads the two
 * connection switches, so this migration moves them onto the rule's channel
 * list (`sourceConnection` `in`), which the composer and the email editor show:
 * a rule that sends a buyer email keeps only the order-taking connections whose
 * switches said "on" for its template. Nothing that was not sent before is sent
 * after. A rule that already names channels keeps only those that were on; a
 * rule left with none is switched off, since a channel list cannot be empty.
 * A rule whose every connection was on is not touched (no list = all channels).
 *
 * `config.buyerEmails` is left in place (its `mailboxId` is still read); the
 * per-template `replyTo` is no longer read: the mailbox's own reply-to applies.
 *
 * `down()` removes the channel list that matches what `up()` computes from the
 * switches still in place. It cannot tell a rule `up()` switched off from one
 * that was off before, so it leaves `isActive` alone (lossy, and in the safe
 * direction: nothing starts sending).
 *
 * The definition-hash canonicalisation is COPIED (see 1967447200000), including
 * the channel-list sort the core canonicaliser applies.
 */
import { createHash } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';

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
  conditions: Condition[];
  actions: unknown[];
}): string {
  const conditions = [...rule.conditions]
    .sort((a, b) => a.field.localeCompare(b.field))
    .map((c) => (c.field === 'sourceConnection' && c.op === 'in' && Array.isArray(c.value) ? { ...c, value: [...(c.value as unknown[])].sort() } : c))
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

interface Condition {
  field: string;
  op?: string;
  value?: unknown;
}

interface RuleRow {
  id: string;
  trigger: string;
  triggerConfig: unknown;
  conditions: Condition[];
  actions: unknown[];
}

/** The rule's buyer-email template, when it sends one. */
function buyerTemplateOf(actions: unknown[]): string | null {
  for (const action of actions) {
    if (isRecord(action) && action.action === 'send-email' && typeof action.buyerEmailTemplate === 'string') {
      return action.buyerEmailTemplate;
    }
  }
  return null;
}

/** The channels a rule's existing condition names, or null for all channels. */
function namedChannels(conditions: Condition[]): string[] | null {
  const c = conditions.find((x) => x.field === 'sourceConnection');
  if (!c) return null;
  if (c.op === 'in' && Array.isArray(c.value)) return c.value.filter((v): v is string => typeof v === 'string');
  return typeof c.value === 'string' ? [c.value] : null;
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
    const connections = await this.orderTakers(queryRunner);
    for (const rule of await this.rules(queryRunner)) {
      const template = buyerTemplateOf(rule.actions);
      if (template === null) continue;
      const on = connections.filter((c) => !wasOff(c.config, template)).map((c) => c.id);
      const named = namedChannels(rule.conditions);
      const keep = named === null ? on : named.filter((id) => on.includes(id));
      if (named === null && keep.length === connections.length) continue;
      if (named !== null && keep.length === named.length) continue;
      const others = rule.conditions.filter((c) => c.field !== 'sourceConnection');
      const conditions = keep.length > 0 ? [...others, { field: 'sourceConnection', op: 'in', value: keep }] : rule.conditions;
      await queryRunner.query(
        `UPDATE "automation_rules" SET "conditions" = $2::jsonb, "definitionHash" = $3${keep.length === 0 ? ', "isActive" = false' : ''} WHERE "id" = $1`,
        [rule.id, JSON.stringify(conditions), definitionHash({ ...rule, conditions })],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const connections = await this.orderTakers(queryRunner);
    for (const rule of await this.rules(queryRunner)) {
      const template = buyerTemplateOf(rule.actions);
      if (template === null) continue;
      const on = connections.filter((c) => !wasOff(c.config, template)).map((c) => c.id).sort();
      const named = namedChannels(rule.conditions);
      if (named === null || JSON.stringify([...named].sort()) !== JSON.stringify(on)) continue;
      const conditions = rule.conditions.filter((c) => c.field !== 'sourceConnection');
      await queryRunner.query(
        `UPDATE "automation_rules" SET "conditions" = $2::jsonb, "definitionHash" = $3 WHERE "id" = $1`,
        [rule.id, JSON.stringify(conditions), definitionHash({ ...rule, conditions })],
      );
    }
  }

  private async orderTakers(queryRunner: QueryRunner): Promise<Array<{ id: string; config: unknown }>> {
    return (await queryRunner.query(
      `SELECT "id", "config" FROM "connections" WHERE "enabledCapabilities" ? 'OrderSource'`,
    )) as Array<{ id: string; config: unknown }>;
  }

  private async rules(queryRunner: QueryRunner): Promise<RuleRow[]> {
    return (await queryRunner.query(
      `SELECT "id", "trigger", "triggerConfig", "conditions", "actions" FROM "automation_rules"`,
    )) as RuleRow[];
  }
}
