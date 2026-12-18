import { describe, expect, it } from 'vitest';
import type { AutomationRule } from '../api/automation.types';
import { groupRulesByTrigger } from './group-rules-by-trigger';

function rule(id: string, trigger: AutomationRule['trigger']): AutomationRule {
  return {
    id,
    name: id,
    trigger,
    triggerConfig: {},
    conditions: [],
    actions: [],
    definitionHash: id,
    isActive: true,
    effectiveFrom: '2026-11-01T00:00:00.000Z',
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: [],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    lastRun: null,
  };
}

describe('groupRulesByTrigger', () => {
  it('should order the groups by the declared event order, not by rule order', () => {
    const { groups } = groupRulesByTrigger([
      rule('a', 'order.shipped'),
      rule('b', 'order.received'),
      rule('c', 'order.shipped'),
    ]);

    expect(groups.map((group) => group.trigger)).toEqual(['order.received', 'order.shipped']);
    expect(groups[1].rules.map((entry) => entry.id)).toEqual(['a', 'c']);
  });

  it('should drop events without rules from the groups and list them as unused', () => {
    const { groups, unused } = groupRulesByTrigger([rule('a', 'order.packed')]);

    expect(groups).toHaveLength(1);
    expect(unused).toHaveLength(10);
    expect(unused).not.toContain('order.packed');
  });

  it('should list every event as unused when there are no rules', () => {
    const { groups, unused } = groupRulesByTrigger([]);

    expect(groups).toEqual([]);
    expect(unused).toHaveLength(11);
  });
});
