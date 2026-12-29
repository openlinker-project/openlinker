/**
 * Composer schema tests (#2365)
 */
import { describe, expect, it } from 'vitest';
import { getMessages } from '../../../shared/i18n';
import {
  createAutomationActionDraftSchema,
  createAutomationComposerSchema,
  createAutomationConditionDraftSchema,
  newActionDraft,
  newConditionDraft,
  toActionInput,
  toConditionInput,
} from './automation-composer.schema';

const schemaCopy = getMessages('automation').composerSchema;
const automationConditionDraftSchema = createAutomationConditionDraftSchema(schemaCopy);
const automationActionDraftSchema = createAutomationActionDraftSchema(schemaCopy);

describe('automationConditionDraftSchema', () => {
  it('should require a value for a non-amount condition', () => {
    const result = automationConditionDraftSchema.safeParse({
      ...newConditionDraft(),
      field: 'orderCountry',
      value: '',
    });
    expect(result.success).toBe(false);
  });

  it('should accept a two-decimal amount', () => {
    const result = automationConditionDraftSchema.safeParse({
      ...newConditionDraft(),
      field: 'orderTotalGross',
      amount: '2000.50',
      currency: 'PLN',
    });
    expect(result.success).toBe(true);
  });

  it('should accept a decimal comma as well as a dot', () => {
    for (const amount of ['199,99', '199.99', '199,5']) {
      const result = automationConditionDraftSchema.safeParse({
        ...newConditionDraft(),
        field: 'orderTotalGross',
        amount,
        currency: 'PLN',
      });
      expect(result.success).toBe(true);
    }
  });

  it('should reject an amount with two separators or three decimals after a comma', () => {
    for (const amount of ['1,234', '1.000,50']) {
      const result = automationConditionDraftSchema.safeParse({
        ...newConditionDraft(),
        field: 'orderTotalGross',
        amount,
        currency: 'PLN',
      });
      expect(result.success).toBe(false);
    }
  });

  it('should reject an amount with three decimals', () => {
    const result = automationConditionDraftSchema.safeParse({
      ...newConditionDraft(),
      field: 'orderTotalGross',
      amount: '1.234',
      currency: 'PLN',
    });
    expect(result.success).toBe(false);
  });

  it('should reject a negative amount', () => {
    const result = automationConditionDraftSchema.safeParse({
      ...newConditionDraft(),
      field: 'orderTotalGross',
      amount: '-1',
      currency: 'PLN',
    });
    expect(result.success).toBe(false);
  });

  it('should not require a value when the amount branch applies', () => {
    // The draft carries every slot so switching `field` keeps what was typed;
    // only the slots the selected field uses are validated.
    const result = automationConditionDraftSchema.safeParse({
      ...newConditionDraft(),
      field: 'orderTotalGross',
      value: '',
      amount: '10',
      currency: 'EUR',
    });
    expect(result.success).toBe(true);
  });
});

describe('toConditionInput', () => {
  it('should emit an inline amount and currency, never a thresholdRef', () => {
    // The declared §5.5 divergence-2 shape.
    const wire = toConditionInput({
      ...newConditionDraft(),
      field: 'orderTotalGross',
      op: 'lt',
      amount: ' 250 ',
      currency: 'pln',
    });

    expect(wire).toEqual({
      field: 'orderTotalGross',
      op: 'lt',
      amount: '250',
      currency: 'PLN',
    });
    expect(wire).not.toHaveProperty('thresholdRef');
  });

  it('should send a decimal comma as the dot the server stores', () => {
    const wire = toConditionInput({
      ...newConditionDraft(),
      field: 'orderTotalGross',
      op: 'gte',
      amount: ' 199,99 ',
      currency: 'PLN',
    });

    expect(wire).toEqual({ field: 'orderTotalGross', op: 'gte', amount: '199.99', currency: 'PLN' });
  });

  it('should emit an eq comparison for the closed-vocabulary fields', () => {
    expect(toConditionInput({ ...newConditionDraft(), field: 'orderCountry', value: 'PL' })).toEqual(
      { field: 'orderCountry', op: 'eq', value: 'PL' },
    );
  });
});

describe('automationActionDraftSchema', () => {
  it('should require a carrier for a dispatch step', () => {
    const result = automationActionDraftSchema.safeParse({
      ...newActionDraft(),
      action: 'dispatch-shipment',
    });
    expect(result.success).toBe(false);
  });

  it('should require a note when lifting a hold, mirroring the manual release', () => {
    const result = automationActionDraftSchema.safeParse({
      ...newActionDraft(),
      action: 'release-hold',
      note: '',
    });
    expect(result.success).toBe(false);
  });

  it('should require a body but not a subject for an email', () => {
    // The narrower accepts an empty subject and rejects an empty body.
    expect(
      automationActionDraftSchema.safeParse({
        ...newActionDraft(),
        action: 'send-email',
        recipientKind: 'buyer',
        subject: '',
        body: 'Your order is on its way.',
      }).success,
    ).toBe(true);
    expect(
      automationActionDraftSchema.safeParse({
        ...newActionDraft(),
        action: 'send-email',
        recipientKind: 'buyer',
        body: '',
      }).success,
    ).toBe(false);
  });

  it('should accept the two parameterless actions with nothing filled in', () => {
    for (const action of ['issue-sales-document', 'relay-status-to-source'] as const) {
      expect(automationActionDraftSchema.safeParse({ ...newActionDraft(), action }).success).toBe(
        true,
      );
    }
  });
});

describe('toActionInput', () => {
  it('should send explicit nulls for the sources that do not exist yet', () => {
    // The narrower accepts null; an omitted key would fail it.
    expect(
      toActionInput({ ...newActionDraft(), action: 'dispatch-shipment', carrierId: 'conn-1' }),
    ).toEqual({
      action: 'dispatch-shipment',
      carrierId: 'conn-1',
      serviceId: null,
      packagePresetId: null,
      cashOnDelivery: false,
    });
  });

  it('should map an empty release reason to "any hold"', () => {
    expect(
      toActionInput({ ...newActionDraft(), action: 'release-hold', holdReason: '', note: 'ok' }),
    ).toEqual({ action: 'release-hold', holdReason: null, note: 'ok' });
  });

  it('should emit the buyer recipient without an address', () => {
    expect(
      toActionInput({
        ...newActionDraft(),
        action: 'send-email',
        recipientKind: 'buyer',
        body: 'hi',
        bodyFormat: 'text',
      }),
    ).toEqual({ action: 'send-email', recipient: { kind: 'buyer' }, subject: '', body: 'hi' });
  });

  it('should mark a body written in the formatted editor as html (#4472)', () => {
    expect(
      toActionInput({ ...newActionDraft(), action: 'send-email', recipientKind: 'buyer', body: '<p>hi</p>' }),
    ).toEqual({ action: 'send-email', recipient: { kind: 'buyer' }, subject: '', body: '<p>hi</p>', bodyFormat: 'html' });
  });

  it('should emit no parameters for A1 and A3', () => {
    expect(toActionInput({ ...newActionDraft(), action: 'issue-sales-document' })).toEqual({
      action: 'issue-sales-document',
    });
  });
});

describe('composer rules added in the redesign (#4402)', () => {
  it('should require a two-letter country code', () => {
    const draft = { ...newConditionDraft(), field: 'orderCountry' as const };
    expect(automationConditionDraftSchema.safeParse({ ...draft, value: 'PL' }).success).toBe(true);
    const result = automationConditionDraftSchema.safeParse({ ...draft, value: 'POL' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(schemaCopy.countryShape);
  });

  it('should require a valid email address for a fixed recipient', () => {
    const draft = { ...newActionDraft(), action: 'send-email' as const, recipientKind: 'address' as const, body: 'x' };
    expect(automationActionDraftSchema.safeParse({ ...draft, address: 'office@shop.pl' }).success).toBe(true);
    expect(automationActionDraftSchema.safeParse({ ...draft, address: 'office' }).success).toBe(false);
  });

  const valid = {
    name: 'Rule',
    trigger: 'order.on_hold_for',
    triggerConfigValue: '48',
    channelScope: 'all' as const,
    channelIds: [] as string[],
    conditions: [],
    actions: [{ ...newActionDraft(), action: 'relay-status-to-source' as const }],
    isActive: false,
    moneyAcknowledged: false,
    effectiveFrom: '2026-11-01',
    effectiveTo: '',
  };

  it('should cap the name at 200 characters', () => {
    const schema = createAutomationComposerSchema(schemaCopy);
    expect(schema.safeParse({ ...valid, name: 'x'.repeat(201) }).success).toBe(false);
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it('should require at least one hour only for an event that carries hours', () => {
    const clock = createAutomationComposerSchema(schemaCopy, { requiresHours: true });
    expect(clock.safeParse({ ...valid, triggerConfigValue: '0' }).success).toBe(false);
    expect(clock.safeParse({ ...valid, triggerConfigValue: '4' }).success).toBe(true);
    expect(createAutomationComposerSchema(schemaCopy).safeParse({ ...valid, triggerConfigValue: '0' }).success).toBe(true);
  });

  it('should require the start date', () => {
    expect(createAutomationComposerSchema(schemaCopy).safeParse({ ...valid, effectiveFrom: '' }).success).toBe(false);
  });
});
