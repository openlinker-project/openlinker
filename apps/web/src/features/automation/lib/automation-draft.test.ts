import { describe, expect, it } from 'vitest';
import type { AutomationRule } from '../api/automation.types';
import { toActionInput } from './automation-composer.schema';
import { isRuleEditable, ruleToValues } from './automation-draft';

function rule(actions: unknown[]): AutomationRule {
  return {
    id: 'r1',
    name: 'Shipped: buyer email',
    trigger: 'order.shipped',
    triggerConfig: {},
    conditions: [],
    actions,
    isActive: true,
    effectiveFrom: '2026-12-01T00:00:00.000Z',
    effectiveTo: null,
    moneyAckAt: null,
  } as unknown as AutomationRule;
}

describe('automation draft round trip (#4472)', () => {
  const seeded = {
    action: 'send-email',
    recipient: { kind: 'buyer' },
    subject: 'Shipped',
    body: 'On its way',
    buyerEmailTemplate: 'shipped',
    senders: { c1: 'mb-1', c2: 'none' },
  };

  it('should let a seeded buyer-email rule be edited', () => {
    expect(isRuleEditable(rule([seeded]))).toBe(true);
  });

  it('should write a seeded step back with its template and senders unchanged', () => {
    const values = ruleToValues(rule([seeded]), null);
    expect(values?.actions.map(toActionInput)).toEqual([seeded]);
  });

  it('should drop an empty sender pick, so the connection default applies', () => {
    const values = ruleToValues(rule([{ ...seeded, buyerEmailTemplate: undefined, senders: undefined }]), null);
    const draft = values?.actions[0];
    if (!draft) throw new Error('no draft');
    expect(toActionInput({ ...draft, senders: { c1: '', c2: 'mb-2' } })).toEqual({
      action: 'send-email',
      recipient: { kind: 'buyer' },
      subject: 'Shipped',
      body: 'On its way',
      senders: { c2: 'mb-2' },
    });
    expect(toActionInput({ ...draft, senders: { c1: '' } })).not.toHaveProperty('senders');
  });

  it('should not send senders for a fixed recipient', () => {
    const values = ruleToValues(rule([{ ...seeded, recipient: { kind: 'address', address: 'a@b.pl' } }]), null);
    const draft = values?.actions[0];
    if (!draft) throw new Error('no draft');
    expect(toActionInput(draft)).not.toHaveProperty('senders');
  });
});
