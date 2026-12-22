/**
 * Buyer-email E2E helpers (#3556)
 *
 * Arm a seeded buyer-email rule (with its per-channel senders, #4472) and
 * wait for an order's buyer-email history - each change paired with a
 * restore, so a spec can leave the stack as it found it.
 *
 * The seeded rule is found by its `send-email` step's `buyerEmailTemplate`,
 * never by its id, the same way the email editor finds it.
 *
 * @module support
 */
import type { ApiClient } from '../api/api-client';
import type {
  AutomationRuleView,
  AutomationRuleWriteInput,
  BuyerEmailDeliveryView,
} from '../api/api.types';
import type { Poller } from './poller';

export type BuyerEmailTemplate = 'order-confirmed' | 'shipped' | 'document-issued' | 'return-received';

const TRIGGER: Record<BuyerEmailTemplate, string> = {
  'order-confirmed': 'order.received',
  shipped: 'order.shipped',
  'document-issued': 'order.document_issued',
  'return-received': 'return.received',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The seeded rule for a template, or `null` when the seed migration has not run. */
export async function findBuyerEmailRule(
  api: ApiClient,
  template: BuyerEmailTemplate
): Promise<AutomationRuleView | null> {
  const rules = await api.automations.listByTrigger(TRIGGER[template]);
  return (
    rules.find((rule) =>
      rule.actions.some(
        (action) => isRecord(action) && action.buyerEmailTemplate === template
      )
    ) ?? null
  );
}

function writeInput(
  rule: AutomationRuleView,
  isActive: boolean,
  senders?: Record<string, string>,
  everyChannel = false
): AutomationRuleWriteInput {
  return {
    name: rule.name,
    trigger: rule.trigger,
    triggerConfig: rule.triggerConfig,
    // #4472: arming drops the rule's channel list, so the test's channel is in scope.
    conditions: everyChannel
      ? rule.conditions.filter((c) => !(isRecord(c) && c.field === 'sourceConnection'))
      : rule.conditions,
    actions:
      senders === undefined
        ? rule.actions
        : rule.actions.map((action) =>
            isRecord(action) && 'buyerEmailTemplate' in action ? { ...action, senders } : action
          ),
    isActive,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo,
  };
}

/** Arm the rule; the returned function puts its previous state back. */
export async function armRule(
  api: ApiClient,
  rule: AutomationRuleView,
  /** #4472: the rule's per-connection senders; `'none'` switches a channel off. Absent keeps them. */
  senders?: Record<string, string>
): Promise<() => Promise<void>> {
  await api.automations.replace(rule.id, writeInput(rule, true, senders, true));
  return async () => {
    await api.automations.replace(rule.id, writeInput(rule, rule.isActive));
  };
}

export async function waitForBuyerEmail(
  api: ApiClient,
  poll: Poller,
  internalOrderId: string,
  template: BuyerEmailTemplate,
  timeoutMs = 120_000
): Promise<BuyerEmailDeliveryView> {
  const rows = await poll.until(
    () => api.buyerEmails.forOrder(internalOrderId),
    (list) => {
      const newest = list.find((row) => row.templateKey === template);
      return newest !== undefined && newest.outcome !== 'pending';
    },
    { timeoutMs, intervalMs: 3_000, message: `a "${template}" buyer email on order ${internalOrderId}` }
  );
  const row = rows.find((candidate) => candidate.templateKey === template);
  if (!row) throw new Error(`no "${template}" buyer email on order ${internalOrderId}`);
  return row;
}
