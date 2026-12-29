/**
 * Rule conditions tests (#4437)
 */
import { describe, expect, it } from 'vitest';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import type { SalesDocumentConditionInput } from '../api/sales-document-rules.types';
import { buildMatrixRows } from './matrix-rows';
import {
  conditionsFromDraft,
  draftFromRule,
  draftIssue,
  emptyDraft,
  ruleCheckSearch,
  ruleGroupKey,
  sameConditions,
  toConditionViews,
  touchesChannel,
  type RuleDraft,
} from './rule-conditions';

const rule = (
  id: string,
  conditions: SalesDocumentConditionInput[],
  extra: Partial<SalesDocumentChannelRule> = {}
): SalesDocumentChannelRule => ({
  id,
  country: 'PL',
  conditions,
  documentKind: 'invoice',
  connectionId: 'kasa',
  effectiveFrom: '2026-11-01T00:00:00.000Z',
  effectiveTo: null,
  provenance: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  status: 'active',
  overlapsWith: [],
  ...extra,
});

const allegro: SalesDocumentConditionInput = {
  field: 'sourceConnection',
  op: 'in',
  values: ['allegro'],
};
const tax: SalesDocumentConditionInput = { field: 'buyerHasTaxId', op: 'eq', boolValue: true };

describe('toConditionViews', () => {
  it('should merge a gte and a lt into one amount band', () => {
    expect(
      toConditionViews([
        { field: 'orderTotalGross', op: 'gte', amount: '450.00', currency: 'PLN' },
        { field: 'orderTotalGross', op: 'lt', amount: '1000.00', currency: 'PLN' },
      ])
    ).toEqual([{ f: 'total', lo: '450.00', hi: '1000.00', cur: 'PLN' }]);
  });

  it('should read notIn as every channel except these', () => {
    expect(
      toConditionViews([{ field: 'sourceConnection', op: 'notIn', values: ['erli'] }])
    ).toEqual([{ f: 'channel', v: ['erli'], not: true }]);
  });
});

describe('touchesChannel and ruleGroupKey', () => {
  it('should apply a channel-free rule to any channel', () => {
    expect(touchesChannel(rule('a', [tax]), 'erli')).toBe(true);
  });

  it('should not apply an "all except" rule to the excepted channel', () => {
    const r = rule('a', [{ field: 'sourceConnection', op: 'notIn', values: ['erli'] }]);
    expect(touchesChannel(r, 'erli')).toBe(false);
    expect(touchesChannel(r, 'allegro')).toBe(true);
    expect(ruleGroupKey(r)).toBe('not:erli');
  });

  it('should group a channel set independent of its order', () => {
    expect(
      ruleGroupKey(rule('a', [{ field: 'sourceConnection', op: 'in', values: ['b', 'a'] }]))
    ).toBe('a+b');
  });
});

describe('ruleCheckSearch', () => {
  it('should turn a rule into the order-check filters', () => {
    const search = ruleCheckSearch(
      rule('a', [
        allegro,
        tax,
        { field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' },
        { field: 'paymentMethod', op: 'in', values: ['cash_on_delivery'] },
      ]),
      'PL',
      null
    );
    expect(Object.fromEntries(search)).toEqual({
      country: 'PL',
      connectionId: 'allegro',
      tax: 'yes',
      amountBelow: '450.00',
      payment: 'cash_on_delivery',
    });
  });

  it('should keep to the channel page connection over the rule channel', () => {
    expect(ruleCheckSearch(rule('a', [allegro]), 'PL', 'erli').get('connectionId')).toBe('erli');
  });
});

describe('the draft', () => {
  it('should round-trip a rule through the draft', () => {
    const r = rule('a', [
      allegro,
      tax,
      { field: 'orderTotalGross', op: 'gte', amount: '100', currency: 'EUR' },
    ]);
    const d = draftFromRule(r, '2026-12-04');
    expect(d.from).toBe('2026-11-01');
    expect(sameConditions(conditionsFromDraft(d), r.conditions)).toBe(true);
  });

  it('should drop an empty channel set and an empty band', () => {
    const d = { ...emptyDraft('2026-12-04', null), order: ['channel', 'total'] as const };
    expect(conditionsFromDraft({ ...d, order: [...d.order] })).toEqual([]);
  });

  it.each([
    [{ order: ['channel'], ch: [] }, 'pickChannel'],
    [{ order: ['pay'], pay: [] }, 'pickPayment'],
    [{ order: ['total'], lo: '500', hi: '100' }, 'amountOrder'],
    [{ order: ['total'], lo: 'abc' }, 'amountOrder'],
    [{ order: ['tax'], prov: '' }, 'pickConnection'],
  ] as const)('should report %o as %s', (patch, issue) => {
    const d = {
      ...emptyDraft('2026-12-04', 'allegro'),
      prov: 'kasa',
      ...patch,
      order: [...patch.order],
    };
    expect(draftIssue(d as RuleDraft, ['invoice'])).toBe(issue);
  });

  it('should refuse a connection that cannot issue the document', () => {
    expect(
      draftIssue({ ...emptyDraft('2026-12-04', 'allegro'), prov: 'kasa', kind: 'invoice' }, [
        'fiscal-receipt',
      ])
    ).toBe('pickConnection');
  });

  it('should accept a complete draft', () => {
    expect(
      draftIssue({ ...emptyDraft('2026-12-04', 'allegro'), prov: 'kasa' }, ['invoice'])
    ).toBeNull();
  });
});

describe('buildMatrixRows', () => {
  const isDeleted = (id: string): boolean => id === 'gone';

  it('should group channels the same rules apply to and give the unknown source its own row', () => {
    const rows = buildMatrixRows([rule('a', [tax])], ['allegro', 'erli'], {
      showUnknown: true,
      isDeleted,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].members).toEqual(['allegro', 'erli', null]);
  });

  it('should keep an unknown source out of channel rules', () => {
    const rows = buildMatrixRows([rule('a', [allegro])], ['allegro', 'erli'], {
      showUnknown: true,
      isDeleted,
    });
    expect(rows.map((r) => r.members)).toEqual([['allegro'], ['erli', null]]);
  });

  it('should mark two rules the server reports as overlapping, and sort that row first', () => {
    const rows = buildMatrixRows(
      [rule('a', [allegro], { overlapsWith: ['b'] }), rule('b', [tax], { overlapsWith: ['a'] })],
      ['allegro', 'erli'],
      { showUnknown: false, isDeleted }
    );
    expect(rows[0].members).toEqual(['allegro']);
    expect(rows[0].clash.get('a')?.id).toBe('b');
    expect(rows[1].clash.size).toBe(0);
  });

  it('should ignore drafts and see a channel-only rule as covering every order', () => {
    const rows = buildMatrixRows(
      [rule('a', [allegro]), rule('d', [tax], { status: 'draft' })],
      ['allegro'],
      { showUnknown: false, isDeleted }
    );
    expect(rows[0].rules.map((r) => r.id)).toEqual(['a']);
    expect(rows[0].catchAll).toBe(true);
  });

  it('should keep a deleted channel on a row of its own', () => {
    const rows = buildMatrixRows([], ['allegro', 'gone'], { showUnknown: false, isDeleted });
    expect(rows.map((r) => r.members)).toEqual([['allegro'], ['gone']]);
  });
});
