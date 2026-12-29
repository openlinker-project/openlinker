import { describe, expect, it } from 'vitest';
import type { AutomationRule } from '../../automation';
import {
  BUYER_EMAIL_MERGE_FIELDS,
  findTemplateRule,
  isSingleEmailAddress,
  readRuleEmail,
  readRuleWording,
  renderPreview,
  withRuleEmail,
} from './buyer-emails-config';

function rule(template: string, isActive = false): AutomationRule {
  return {
    id: `rule-${template}`,
    name: `Buyer email: ${template}`,
    trigger: 'order.shipped',
    triggerConfig: {},
    conditions: [],
    actions: [
      {
        action: 'send-email',
        recipient: { kind: 'buyer' },
        subject: 'Hi {order.reference}',
        body: 'Body',
        buyerEmailTemplate: template,
      },
    ],
    definitionHash: 'h',
    isActive,
    effectiveFrom: '2026-10-29',
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: [],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-10-29T00:00:00.000Z',
    updatedAt: '2026-10-29T00:00:00.000Z',
    lastRun: null,
  };
}

describe('buyer emails config helpers (#3555)', () => {
  it('should accept one bare address only', () => {
    expect(isSingleEmailAddress('a@b.pl')).toBe(true);
    expect(isSingleEmailAddress('a@b.pl, c@d.pl')).toBe(false);
    expect(isSingleEmailAddress('Shop <a@b.pl>')).toBe(false);
  });

  it('should find the seeded rule by its template marker and replace only its wording', () => {
    const rules = [rule('return-received'), rule('shipped', true)];
    const found = findTemplateRule(rules, 'shipped');
    if (!found) throw new Error('the shipped rule was not found');
    expect(found.id).toBe('rule-shipped');
    expect(readRuleWording(found)).toEqual({ subject: 'Hi {order.reference}', body: 'Body' });

    const write = withRuleEmail(
      found,
      { subject: 'New', body: '<p>New body</p>', bodyFormat: 'html', senders: { 'c-1': 'none' } },
      true,
    );
    expect(write.actions[0]).toEqual({
      action: 'send-email',
      recipient: { kind: 'buyer' },
      subject: 'New',
      body: '<p>New body</p>',
      bodyFormat: 'html',
      senders: { 'c-1': 'none' },
      buyerEmailTemplate: 'shipped',
    });
    expect(write.isActive).toBe(true);
    expect(readRuleEmail({ ...found, actions: write.actions })).toMatchObject({
      bodyFormat: 'html',
      senders: { 'c-1': 'none' },
    });
  });

  it('should drop the senders key when no channel differs from its default (#4472)', () => {
    const found = rule('shipped');
    const write = withRuleEmail(found, { subject: 'S', body: 'B', bodyFormat: 'text', senders: {} }, false);
    expect(write.actions[0]).not.toHaveProperty('senders');
    expect(readRuleEmail(found)).toMatchObject({ bodyFormat: 'text', senders: {} });
  });

  it('should write the channels the email goes out on as the channel list of the rule (#4472)', () => {
    const found = rule('shipped');
    const content = { subject: 'S', body: 'B', bodyFormat: 'text' as const, senders: {} };
    expect(withRuleEmail(found, { ...content, scope: ['c-1'] }, true).conditions).toEqual([
      { field: 'sourceConnection', op: 'in', value: ['c-1'] },
    ]);
    expect(withRuleEmail(found, { ...content, scope: null }, true).conditions).toEqual([]);
  });

  it('should fill known variables in the preview and leave unknown ones', () => {
    expect(renderPreview('Order {order.reference} {foo}')).toBe('Order SHOP-4821 {foo}');
  });

  it('should offer only buyer-facing merge fields, each with a preview sample', () => {
    expect(BUYER_EMAIL_MERGE_FIELDS).toEqual([
      'order.reference',
      'order.total',
      'order.placedAt',
      'buyer.name',
      'shipment.tracking',
    ]);
    for (const field of BUYER_EMAIL_MERGE_FIELDS) {
      expect(renderPreview(`{${field}}`)).not.toBe(`{${field}}`);
    }
  });
});
