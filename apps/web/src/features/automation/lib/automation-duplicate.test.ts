import { describe, expect, it } from 'vitest';
import type { AutomationRule } from '../api/automation.types';
import type { AutomationComposerValues } from './automation-composer.schema';
import { newActionDraft, newConditionDraft } from './automation-composer.schema';
import { findDuplicateRule } from './automation-duplicate';

function values(overrides: Partial<AutomationComposerValues> = {}): AutomationComposerValues {
  return {
    name: 'x',
    trigger: 'order.packed',
    triggerConfigValue: '24',
    channelScope: 'all',
    channelIds: [],
    conditions: [],
    actions: [{ ...newActionDraft(), action: 'relay-status-to-source' }],
    isActive: false,
    moneyAcknowledged: false,
    effectiveFrom: '2026-11-01',
    effectiveTo: '',
    ...overrides,
  };
}

function rule(overrides: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 'r1',
    name: 'Existing',
    trigger: 'order.packed',
    triggerConfig: {},
    conditions: [],
    actions: [{ action: 'relay-status-to-source' }],
    definitionHash: 'h',
    isActive: true,
    effectiveFrom: '2026-10-01T00:00:00.000Z',
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: [],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    lastRun: null,
    ...overrides,
  };
}

const conn = (value: string): AutomationComposerValues['conditions'][number] => ({
  ...newConditionDraft(),
  field: 'sourceConnection',
  value,
});

describe('findDuplicateRule', () => {
  it('should find an identical rule with an open-ended window', () => {
    expect(findDuplicateRule({ values: values(), configKey: null, rules: [rule()] })?.name).toBe('Existing');
  });

  it('should ignore the order of the conditions', () => {
    const existing = rule({
      conditions: [
        { field: 'sourceConnection', op: 'eq', value: 'a' },
        { field: 'orderCountry', op: 'eq', value: 'PL' },
      ],
    });
    const draft = values({
      conditions: [{ ...newConditionDraft(), field: 'orderCountry', value: 'PL' }, conn('a')],
    });

    expect(findDuplicateRule({ values: draft, configKey: null, rules: [existing] })).not.toBeNull();
  });

  it('should allow the same rule in a window that does not overlap', () => {
    const existing = rule({ effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: '2026-02-01T00:00:00.000Z' });

    expect(findDuplicateRule({ values: values(), configKey: null, rules: [existing] })).toBeNull();
  });

  it('should treat an open end as never ending', () => {
    const existing = rule({ effectiveFrom: '2026-12-01T00:00:00.000Z' });

    expect(
      findDuplicateRule({ values: values({ effectiveTo: '' }), configKey: null, rules: [existing] }),
    ).not.toBeNull();
  });

  it('should not report a rule as a duplicate of itself while editing', () => {
    expect(
      findDuplicateRule({ values: values(), configKey: null, editingId: 'r1', rules: [rule()] }),
    ).toBeNull();
  });

  it('should tell apart a different step, trigger or condition', () => {
    expect(
      findDuplicateRule({
        values: values({ actions: [{ ...newActionDraft(), action: 'issue-sales-document' }] }),
        configKey: null,
        rules: [rule()],
      }),
    ).toBeNull();
    expect(
      findDuplicateRule({ values: values({ trigger: 'order.shipped' }), configKey: null, rules: [rule()] }),
    ).toBeNull();
    expect(
      findDuplicateRule({ values: values({ conditions: [conn('a')] }), configKey: null, rules: [rule()] }),
    ).toBeNull();
  });

  it('should compare the trigger config under its key', () => {
    const existing = rule({ trigger: 'order.on_hold_for', triggerConfig: { withinHours: 48 } });

    expect(
      findDuplicateRule({
        values: values({ trigger: 'order.on_hold_for', triggerConfigValue: '48' }),
        configKey: 'withinHours',
        rules: [existing],
      }),
    ).not.toBeNull();
    expect(
      findDuplicateRule({
        values: values({ trigger: 'order.on_hold_for', triggerConfigValue: '24' }),
        configKey: 'withinHours',
        rules: [existing],
      }),
    ).toBeNull();
  });
});
