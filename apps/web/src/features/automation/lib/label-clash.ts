/**
 * Label clash (#4387, 4.5)
 *
 * Two paths can buy a label for the same order: the holder connection's
 * `autoDispatch` (at acceptance) and an automation rule with a
 * `dispatch-shipment` step. Pure, so the packing page and the automation
 * composer say the same thing about the same rule.
 *
 * @module apps/web/src/features/automation/lib
 */
import type { AutomationTrigger } from '../api/automation.types';

/** The triggers whose rules run after the order was accepted, so the label is already bought. */
export const LABEL_CLASH_TRIGGERS: readonly AutomationTrigger[] = [
  'order.packed',
  'order.hold.released',
  'order.dispatch_deadline_near',
  'order.paid',
];

export const DISPATCH_SHIPMENT_ACTION = 'dispatch-shipment';

export interface LabelClashRule {
  readonly trigger: AutomationTrigger;
  readonly isActive: boolean;
  /** The action code of every step, in order. */
  readonly actions: readonly string[];
}

/**
 * True when the rule is active, buys a label, runs on one of the
 * `LABEL_CLASH_TRIGGERS`, and the holder connection already buys labels when an
 * order is accepted.
 */
export function hasLabelClash(rule: LabelClashRule, autoDispatchOn: boolean): boolean {
  return (
    autoDispatchOn &&
    rule.isActive &&
    LABEL_CLASH_TRIGGERS.includes(rule.trigger) &&
    rule.actions.includes(DISPATCH_SHIPMENT_ACTION)
  );
}
