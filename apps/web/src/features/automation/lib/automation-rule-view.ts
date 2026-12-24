/**
 * A stored rule, read for display (#4399)
 *
 * `AutomationRule.conditions` and `.actions` are `unknown[]` on the wire, so a
 * rule saved by a newer build never fails the page. This reads what the card
 * needs and leaves the rest: a condition or step this build cannot read is
 * dropped from the SENTENCE, never from the rule, and the count of what was
 * dropped is returned so the card can say so rather than render a shorter rule
 * as if it were the whole one.
 *
 * @module apps/web/src/features/automation/lib
 */
import type { AutomationRule } from '../api/automation.types';

export type RuleConditionView =
  | { field: 'sourceConnection'; connectionIds: string[] }
  | { field: 'orderCountry'; country: string }
  | { field: 'holdReason'; reason: string }
  | { field: 'orderTotalGross'; op: 'gte' | 'lt'; amount: string; currency: string };

export interface RuleStepView {
  action: string;
  carrierId: string | null;
  recipient: 'buyer' | 'address' | null;
  address: string | null;
  /** Set on the system's own buyer-email rules (#3500); the template lives on another page. */
  buyerEmailTemplate: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function readRuleConditions(conditions: readonly unknown[]): {
  conditions: RuleConditionView[];
  unreadable: number;
} {
  const read: RuleConditionView[] = [];
  let unreadable = 0;
  for (const raw of conditions) {
    const c = asRecord(raw);
    const field = c?.field;
    if (c === null) {
      unreadable += 1;
    } else if (field === 'sourceConnection' && text(c.value) !== null) {
      read.push({ field, connectionIds: [c.value as string] });
    } else if (
      field === 'sourceConnection' &&
      Array.isArray(c.value) &&
      c.value.length > 0 &&
      c.value.every((id) => text(id) !== null)
    ) {
      read.push({ field, connectionIds: c.value as string[] });
    } else if (field === 'orderCountry' && text(c.value) !== null) {
      read.push({ field, country: c.value as string });
    } else if (field === 'holdReason' && text(c.value) !== null) {
      read.push({ field, reason: c.value as string });
    } else if (
      field === 'orderTotalGross' &&
      (c.op === 'gte' || c.op === 'lt') &&
      text(c.amount) !== null &&
      text(c.currency) !== null
    ) {
      read.push({
        field,
        op: c.op,
        amount: c.amount as string,
        currency: c.currency as string,
      });
    } else {
      unreadable += 1;
    }
  }
  return { conditions: read, unreadable };
}

export function readRuleSteps(actions: readonly unknown[]): RuleStepView[] {
  const steps: RuleStepView[] = [];
  for (const raw of actions) {
    const a = asRecord(raw);
    const action = text(a?.action);
    if (a === null || action === null) continue;
    const recipient = asRecord(a.recipient);
    steps.push({
      action,
      carrierId: text(a.carrierId),
      recipient:
        recipient?.kind === 'buyer' ? 'buyer' : recipient?.kind === 'address' ? 'address' : null,
      address: text(recipient?.address),
      buyerEmailTemplate: text(a.buyerEmailTemplate) !== null,
    });
  }
  return steps;
}

/** The system's own buyer-email rule: any `send-email` step carrying a template key. */
export function isSeededBuyerEmailRule(rule: Pick<AutomationRule, 'actions'>): boolean {
  return readRuleSteps(rule.actions).some(
    (step) => step.action === 'send-email' && step.buyerEmailTemplate,
  );
}

/** The `hours` the rule waits, for the two clock events; null on every other rule. */
export function readRuleHours(rule: Pick<AutomationRule, 'triggerConfig'>): number | null {
  for (const value of Object.values(rule.triggerConfig)) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}
