/**
 * evaluateSalesDocumentRules — unit spec (#2170, ADR-041 decision 5, narrowed)
 *
 * @module libs/core/src/sales-documents/domain/domain-services
 */
import {
  evaluateSalesDocumentRules,
  type SalesDocumentRuleEngineInput,
} from './evaluate-sales-document-rules';
import type {
  SalesDocumentOrderFacts,
  SalesDocumentRuleFact,
} from '../types/sales-document-order-facts.types';

const NOW = new Date('2027-06-01T00:00:00.000Z');

function order(overrides: Partial<SalesDocumentOrderFacts> = {}): SalesDocumentOrderFacts {
  return {
    country: 'PL',
    totalGross: 100,
    currency: 'PLN',
    taxTreatment: 'inclusive',
    buyerHasTaxId: false,
    ...overrides,
  };
}

function rule(overrides: Partial<SalesDocumentRuleFact> = {}): SalesDocumentRuleFact {
  return {
    id: 'rule-1',
    conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }],
    documentKind: 'fiscal-receipt',
    connectionId: 'conn-receipt-only',
    effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
    effectiveTo: null,
    ...overrides,
  };
}

function baseInput(overrides: Partial<SalesDocumentRuleEngineInput> = {}): SalesDocumentRuleEngineInput {
  return {
    order: order(),
    countryRules: [],
    countryDefaults: [],
    restOfWorldRules: [],
    restOfWorldDefaults: [],
    now: NOW,
    ...overrides,
  };
}

describe('evaluateSalesDocumentRules (#2170)', () => {
  describe('rule lifecycle (#4488)', () => {
    it('should never route a draft, and fall to the default instead', () => {
      const input = baseInput({
        countryRules: [rule({ status: 'draft' })],
        countryDefaults: [{ documentKind: 'invoice', connectionId: 'conn-default' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-default',
      });
    });

    it('should not let a draft collide with an active rule', () => {
      const input = baseInput({
        countryRules: [rule({ id: 'active' }), rule({ id: 'draft', status: 'draft', connectionId: 'other' })],
      });
      expect(evaluateSalesDocumentRules(input)).toMatchObject({ kind: 'route', ruleId: 'active' });
    });

    it('should treat a country with only drafts as unconfigured and use Rest of world', () => {
      const input = baseInput({
        countryRules: [rule({ status: 'draft' })],
        restOfWorldDefaults: [{ documentKind: 'invoice', connectionId: 'conn-world' }],
      });
      expect(evaluateSalesDocumentRules(input)).toMatchObject({ connectionId: 'conn-world' });
    });

    it('should compare a rule date with the order placement, not with now', () => {
      const dated = rule({ effectiveFrom: new Date('2027-05-01T00:00:00.000Z') });
      const before = baseInput({
        countryRules: [dated],
        order: order({ placedAt: new Date('2027-04-30T12:00:00.000Z') }),
      });
      const after = baseInput({
        countryRules: [dated],
        order: order({ placedAt: new Date('2027-05-02T12:00:00.000Z') }),
      });
      expect(evaluateSalesDocumentRules(before)).toMatchObject({ kind: 'unresolved' });
      expect(evaluateSalesDocumentRules(after)).toMatchObject({ kind: 'route', ruleId: 'rule-1' });
    });

    it('should fall back to now when the order carries no placement time', () => {
      const future = rule({ effectiveFrom: new Date('2027-07-01T00:00:00.000Z') });
      expect(evaluateSalesDocumentRules(baseInput({ countryRules: [future] }))).toMatchObject({
        kind: 'unresolved',
      });
    });
  });

  describe('tier 1 — rule match', () => {
    it('should route to the single matching rule for the order country', () => {
      const input = baseInput({ countryRules: [rule()] });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-receipt-only',
        ruleId: 'rule-1',
      });
    });

    it('should evaluate multi-condition rules with AND semantics', () => {
      const highValueRule = rule({
        id: 'rule-high',
        conditions: [
          { field: 'buyerHasTaxId', op: 'eq', value: true },
          { field: 'orderTotalGross', op: 'gte', amount: '450.00', currency: 'PLN' },
        ],
        documentKind: 'invoice',
        connectionId: 'conn-infakt',
      });
      const input = baseInput({
        order: order({ buyerHasTaxId: true, totalGross: 500 }),
        countryRules: [highValueRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-infakt',
        ruleId: 'rule-high',
      });
    });

    it('should not match a rule outside its effective date range', () => {
      const expired = rule({ effectiveFrom: new Date('2020-01-01'), effectiveTo: new Date('2026-12-31') });
      const input = baseInput({ countryRules: [expired], now: new Date('2027-01-01') });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-matching-rule',
      });
    });

    it('should match an orderCountry condition stored in stray case against the normalised order country (#3176)', () => {
      // A rule authored before #3176 persists `pl` in its `conditions` jsonb,
      // and `resolveRouting` now always hands the evaluator an uppercased
      // `order.country` — a strict compare would make that rule permanently
      // unmatchable. The migration cannot rewrite the stored value without
      // desynchronising `conditions_hash`, so the fold lives here.
      const legacy = rule({ conditions: [{ field: 'orderCountry', op: 'eq', value: 'pl' }] });
      const input = baseInput({ order: order({ country: 'PL' }), countryRules: [legacy] });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-receipt-only',
        ruleId: 'rule-1',
      });
    });

    it('should still not match an orderCountry condition naming a DIFFERENT country', () => {
      const other = rule({ conditions: [{ field: 'orderCountry', op: 'eq', value: 'de' }] });
      const input = baseInput({ order: order({ country: 'PL' }), countryRules: [other] });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-matching-rule',
      });
    });

    it('should resolve unresolved/conflicting-rules-equal-priority when two DIFFERENT rules both match (no priority field)', () => {
      const ruleA = rule({ id: 'a', conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }] });
      const ruleB = rule({
        id: 'b',
        conditions: [{ field: 'orderCountry', op: 'eq', value: 'PL' }],
        connectionId: 'conn-other',
      });
      const input = baseInput({ countryRules: [ruleA, ruleB] });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'conflicting-rules-equal-priority',
      });
    });
  });

  describe('tier 2 — country default', () => {
    it('should fall back to the single country default when no rule matches', () => {
      const nonMatching = rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] });
      const input = baseInput({
        countryRules: [nonMatching],
        countryDefaults: [{ documentKind: 'invoice', connectionId: 'conn-infakt' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-infakt',
      });
    });

    it('should resolve unresolved/ambiguous-connection-no-primary when both per-kind defaults are configured and no rule discriminates', () => {
      const input = baseInput({
        countryDefaults: [
          { documentKind: 'invoice', connectionId: 'conn-infakt' },
          { documentKind: 'fiscal-receipt', connectionId: 'conn-receipt-only' },
        ],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'ambiguous-connection-no-primary',
      });
    });
  });

  describe('tier 3 — fall through to Rest of world', () => {
    it("should fall through to '★ Rest of world' when the order's own country has no rules and no defaults", () => {
      const input = baseInput({
        order: order({ country: 'DE' }),
        restOfWorldRules: [rule({ connectionId: 'conn-row' })],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-row',
        ruleId: 'rule-1',
      });
    });

    // #4507: a country with rules and NO last row inherits Rest of world, so
    // the first rule in a country never silently holds the rest of it.
    it('should fall through to Rest of world when the country has one rule and no last row', () => {
      const nonMatching = rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] });
      const input = baseInput({
        countryRules: [nonMatching],
        restOfWorldRules: [rule({ id: 'rule-row', connectionId: 'conn-row' })],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-row',
        ruleId: 'rule-row',
      });
    });

    it('should fall through to Rest of world when the last row is inherit', () => {
      const input = baseInput({
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] })],
        countryDefaults: [{ mode: 'inherit', documentKind: null, connectionId: null }],
        restOfWorldDefaults: [{ mode: 'document', documentKind: 'invoice', connectionId: 'conn-world' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-world',
      });
    });

    it('should hold with country-set-to-hold when the last row is hold, without consulting Rest of world', () => {
      const input = baseInput({
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] })],
        countryDefaults: [{ mode: 'hold', documentKind: null, connectionId: null }],
        restOfWorldDefaults: [{ mode: 'document', documentKind: 'invoice', connectionId: 'conn-world' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'country-set-to-hold',
      });
    });

    it('should still route a matching rule when the last row is hold', () => {
      const input = baseInput({
        countryRules: [rule()],
        countryDefaults: [{ mode: 'hold', documentKind: null, connectionId: null }],
      });
      expect(evaluateSalesDocumentRules(input)).toMatchObject({ kind: 'route', ruleId: 'rule-1' });
    });

    it('should route a document last row exactly as before', () => {
      const input = baseInput({
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] })],
        countryDefaults: [{ mode: 'document', documentKind: 'invoice', connectionId: 'conn-default' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-default',
      });
    });

    it('should hold a document last row that names no connection rather than guess one', () => {
      const input = baseInput({
        countryDefaults: [{ mode: 'document', documentKind: 'invoice', connectionId: null }],
        restOfWorldDefaults: [{ documentKind: 'invoice', connectionId: 'conn-world' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({ kind: 'unresolved', reason: 'country-set-to-hold' });
    });

    it('should answer no-matching-rule, not no-configuration-for-country, when the country has rules but nothing anywhere matches', () => {
      const input = baseInput({
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] })],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-matching-rule',
      });
    });
  });

  describe('tier 4 — nothing configured anywhere', () => {
    it('should resolve unresolved/no-configuration-for-country when neither the country nor Rest of world is configured', () => {
      const input = baseInput();
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-configuration-for-country',
      });
    });
  });

  describe('currency and net-priced safety (never a silent FX conversion)', () => {
    const amountRule = rule({
      conditions: [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }],
    });

    // #4437: an amount in another currency is a plain non-match, so the order
    // falls through instead of being held.
    it('should fall to the country default when the order currency differs from the amount currency', () => {
      const input = baseInput({
        order: order({ currency: 'EUR' }),
        countryRules: [amountRule],
        countryDefaults: [{ documentKind: 'invoice', connectionId: 'conn-default' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-default',
      });
    });

    it('should not hold an EUR net-priced order on a PLN amount rule it could never match', () => {
      const input = baseInput({
        order: order({ currency: 'EUR', taxTreatment: 'exclusive' }),
        countryRules: [amountRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-matching-rule',
      });
    });

    // Review finding 11: the type's own doc comment says a MISSING taxTreatment
    // resolves the same as `exclusive`, but the evaluator previously only
    // checked `=== 'exclusive'` and silently treated `undefined` as
    // gross-comparable — letting an order with genuinely unknown tax
    // treatment match an amount-threshold rule it shouldn't.
    it('should resolve unresolved/net-priced-order when taxTreatment is UNDEFINED, not just when it is exclusive', () => {
      const input = baseInput({
        order: order({ taxTreatment: undefined }),
        countryRules: [amountRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'net-priced-order',
      });
    });

    it('should resolve unresolved/net-priced-order for an exclusive (net) total, never guessing the gross amount', () => {
      const input = baseInput({
        order: order({ taxTreatment: 'exclusive' }),
        countryRules: [amountRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'net-priced-order',
      });
    });

    it('should match cleanly when currency and tax treatment both check out', () => {
      const input = baseInput({
        order: order({ totalGross: 100, currency: 'PLN', taxTreatment: 'inclusive' }),
        countryRules: [amountRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-receipt-only',
        ruleId: 'rule-1',
      });
    });

    // Review finding 3: a later rule's own data problem must never discard
    // an already-found clean match from an earlier rule in the same scope.
    it('should still route on a clean match even when a LATER rule in the scope has a currency mismatch', () => {
      const cleanRule = rule({ id: 'clean', conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }] });
      const brokenRule = rule({
        id: 'broken',
        conditions: [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }],
        connectionId: 'conn-other',
      });
      const input = baseInput({
        order: order({ currency: 'EUR' }),
        countryRules: [cleanRule, brokenRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-receipt-only',
        ruleId: 'clean',
      });
    });

    it('should still route on a clean match even when an EARLIER rule in the scope has a currency mismatch', () => {
      const brokenRule = rule({
        id: 'broken',
        conditions: [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }],
        connectionId: 'conn-other',
      });
      const cleanRule = rule({ id: 'clean', conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }] });
      const input = baseInput({
        order: order({ currency: 'EUR' }),
        countryRules: [brokenRule, cleanRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-receipt-only',
        ruleId: 'clean',
      });
    });

    it('should still resolve the net-priced problem when NOTHING in the scope matches cleanly', () => {
      const brokenRule = rule({
        id: 'broken',
        conditions: [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }],
      });
      const nonMatching = rule({ id: 'other', conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] });
      const input = baseInput({
        order: order({ taxTreatment: 'exclusive' }),
        countryRules: [nonMatching, brokenRule],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'net-priced-order',
      });
    });

    it('should not hold a net-priced order on a rule another condition already rules out', () => {
      const ruledOut = rule({
        conditions: [
          { field: 'buyerHasTaxId', op: 'eq', value: true },
          { field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' },
        ],
      });
      const input = baseInput({
        order: order({ taxTreatment: 'exclusive', buyerHasTaxId: false }),
        countryRules: [ruledOut],
        countryDefaults: [{ documentKind: 'fiscal-receipt', connectionId: 'conn-default' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-default',
      });
    });

    // An `unknown` never matches, so a rule with one would not have matched a
    // gross total either: it must not hold the order (review of #4487).
    it('should not hold a net-priced order on a rule whose other condition is unknown', () => {
      const b2cRule = rule({
        conditions: [
          { field: 'buyerHasTaxId', op: 'eq', value: false },
          { field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' },
        ],
      });
      for (const taxTreatment of ['exclusive', undefined] as const) {
        const input = baseInput({
          order: order({ taxTreatment, buyerHasTaxId: undefined }),
          countryRules: [b2cRule],
          countryDefaults: [{ documentKind: 'invoice', connectionId: 'conn-default' }],
        });
        expect(evaluateSalesDocumentRules(input)).toEqual({
          kind: 'route',
          documentKind: 'invoice',
          connectionId: 'conn-default',
        });
      }
    });
  });

  // #2173 (ADR-041 decision 5's own blocked prerequisite): the `Order`
  // contract carries no buyer-tax-id field yet, so every real-order caller
  // (`AutoIssueTriggerService`'s order-facts mapper) supplies `undefined`,
  // never `false`. These pin the evaluator's EXISTING handling of that
  // (unchanged by #2173 — the issue only feeds it real data): `undefined`
  // matches neither `true` nor `false`, so a `buyerHasTaxId` condition never
  // matches, never throws, and never silently coerces to a guess.
  describe('an unknown buyerHasTaxId (undefined) never matches (#2173)', () => {
    it('should NOT match a buyerHasTaxId: true condition when the fact is undefined', () => {
      const input = baseInput({
        order: order({ buyerHasTaxId: undefined }),
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] })],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-matching-rule',
      });
    });

    it('should NOT match a buyerHasTaxId: false condition when the fact is undefined either — never treated as "known false"', () => {
      const input = baseInput({
        order: order({ buyerHasTaxId: undefined }),
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }] })],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'unresolved',
        reason: 'no-matching-rule',
      });
    });

    it('should fall through cleanly to the country default when the only rule needs a known buyerHasTaxId', () => {
      const input = baseInput({
        order: order({ buyerHasTaxId: undefined }),
        countryRules: [rule({ conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] })],
        countryDefaults: [{ documentKind: 'invoice', connectionId: 'conn-infakt' }],
      });
      expect(evaluateSalesDocumentRules(input)).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-infakt',
      });
    });
  });
});
