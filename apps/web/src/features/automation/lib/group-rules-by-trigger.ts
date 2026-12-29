/**
 * Group the rules under the event that starts them (#4397)
 *
 * Pure. The index shows one section per event that has at least one rule, in
 * the order the backend declares the events (`AUTOMATION_TRIGGER_VALUES`, the
 * mockup's `TRIGS`), and a list of the events that have none. A rule whose
 * trigger this build does not know cannot reach here: the schema parse already
 * drops it and counts it, so there is no "other" bucket to invent.
 *
 * @module apps/web/src/features/automation/lib
 */
import { AUTOMATION_TRIGGER_VALUES, type AutomationRule, type AutomationTrigger } from '../api/automation.types';
import { GIFT_AUTOMATION_TRIGGER } from '../api/automation.types';

export interface AutomationRuleGroup {
  trigger: AutomationTrigger;
  rules: AutomationRule[];
}

export interface GroupedAutomationRules {
  /** Events with at least one rule, in declaration order. */
  groups: AutomationRuleGroup[];
  /** Events with no rule, in declaration order. */
  unused: AutomationTrigger[];
}

export function groupRulesByTrigger(rules: readonly AutomationRule[]): GroupedAutomationRules {
  const groups: AutomationRuleGroup[] = [];
  const unused: AutomationTrigger[] = [];
  for (const trigger of AUTOMATION_TRIGGER_VALUES) {
    // Gift promotions are composed on their own page (#3940); their trigger is
    // not a member of the union, so this only guards a future widening.
    if ((trigger as string) === GIFT_AUTOMATION_TRIGGER) continue;
    const forTrigger = rules.filter((rule) => rule.trigger === trigger);
    if (forTrigger.length > 0) groups.push({ trigger, rules: forTrigger });
    else unused.push(trigger);
  }
  return { groups, unused };
}
