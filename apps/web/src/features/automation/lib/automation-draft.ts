/**
 * Saved rule <-> composer draft (#4404)
 *
 * The composer's draft is flat (every slot a row may use); the wire shape is a
 * discriminated union. `toConditionInput` / `toActionInput` project forward at
 * save; this module reads a saved rule back into a draft for edit and
 * duplicate.
 *
 * A rule is only editable when EVERY condition and step reads back. Editing a
 * rule this build can only partly read would save the readable part and drop
 * the rest, which is a silent change to a rule that is running.
 *
 * @module apps/web/src/features/automation/lib
 */
import type { AutomationRule } from '../api/automation.types';
import type {
  AutomationActionDraft,
  AutomationComposerValues,
  AutomationConditionDraft,
} from './automation-composer.schema';
import { readChannelScope } from './channel-scope';
import { newActionDraft, newConditionDraft } from './automation-composer.schema';
import { readSenders } from './buyer-email-senders';

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The channel list is read as the rule's scope, never as an "only if" row (#4472). */
function isChannelCondition(raw: unknown): boolean {
  return record(raw)?.field === 'sourceConnection';
}

function readCondition(raw: unknown): AutomationConditionDraft | null {
  const c = record(raw);
  if (c === null) return null;
  const base = newConditionDraft();
  switch (c.field) {
    case 'orderCountry':
    case 'holdReason':
      return str(c.value).length > 0 ? { ...base, field: c.field, value: str(c.value) } : null;
    case 'orderTotalGross':
      return (c.op === 'gte' || c.op === 'lt') && str(c.amount).length > 0 && str(c.currency).length > 0
        ? { ...base, field: 'orderTotalGross', op: c.op, amount: str(c.amount), currency: str(c.currency) }
        : null;
    default:
      return null;
  }
}

function readAction(raw: unknown): AutomationActionDraft | null {
  const a = record(raw);
  if (a === null) return null;
  const base = newActionDraft();
  switch (a.action) {
    case 'issue-sales-document':
    case 'relay-status-to-source':
      return { ...base, action: a.action };
    case 'dispatch-shipment':
      return {
        ...base,
        action: 'dispatch-shipment',
        carrierId: str(a.carrierId),
        cashOnDelivery: a.cashOnDelivery === true,
      };
    case 'send-email': {
      const recipient = record(a.recipient);
      if (recipient === null) return null;
      return {
        ...base,
        action: 'send-email',
        recipientKind: recipient.kind === 'buyer' ? 'buyer' : 'address',
        address: str(recipient.address),
        subject: str(a.subject),
        body: str(a.body),
        bodyFormat: a.bodyFormat === 'html' ? 'html' : 'text',
        senders: readSenders(a.senders),
        buyerEmailTemplate: str(a.buyerEmailTemplate),
      };
    }
    case 'place-hold':
      return { ...base, action: 'place-hold', holdReason: str(a.reason), note: str(a.note) };
    case 'release-hold':
      return { ...base, action: 'release-hold', holdReason: str(a.holdReason), note: str(a.note) };
    default:
      return null;
  }
}

/** True when every condition and step of the rule reads back into the composer. */
export function isRuleEditable(rule: AutomationRule): boolean {
  // #4472: a seeded buyer-email rule is editable too - its template marker
  // rides through the draft unchanged.
  return (
    rule.conditions.every((c) => (isChannelCondition(c) ? readChannelScope([c]) !== null : readCondition(c) !== null)) &&
    rule.actions.length > 0 &&
    rule.actions.every((a) => readAction(a) !== null)
  );
}

function dateOnly(iso: string | null): string {
  return iso === null ? '' : iso.slice(0, 10);
}

/** The draft values of a saved rule, or null when it cannot be read whole. */
export function ruleToValues(
  rule: AutomationRule,
  configKey: string | null,
): AutomationComposerValues | null {
  if (!isRuleEditable(rule)) return null;
  const configured = configKey === null ? undefined : rule.triggerConfig[configKey];
  const scope = readChannelScope(rule.conditions);
  return {
    name: rule.name,
    trigger: rule.trigger,
    triggerConfigValue: typeof configured === 'number' ? String(configured) : '24',
    channelScope: scope === null ? 'all' : 'some',
    channelIds: scope ?? [],
    conditions: rule.conditions
      .filter((c) => !isChannelCondition(c))
      .map((c) => readCondition(c) as AutomationConditionDraft),
    actions: rule.actions.map((a) => readAction(a) as AutomationActionDraft),
    isActive: rule.isActive,
    // Pre-ticked when the rule was already acknowledged; the tick is still
    // shown and still sent on every arming save.
    moneyAcknowledged: rule.moneyAckAt !== null,
    effectiveFrom: dateOnly(rule.effectiveFrom),
    effectiveTo: dateOnly(rule.effectiveTo),
  };
}
