/**
 * traceSalesDocumentRules - unit spec (#4437)
 *
 * Tri-state reading of every condition field, and each tier of the ladder the
 * trace reports.
 *
 * @module libs/core/src/sales-documents/domain/domain-services
 */
import {
  evaluateSalesDocumentRules,
  traceSalesDocumentRules,
  type SalesDocumentRuleEngineInput,
} from './evaluate-sales-document-rules';
import type { SalesDocumentCondition } from '../types/sales-document-condition.types';
import type { SalesDocumentRoutingTrace } from '../types/sales-document-routing-trace.types';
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
    sourceConnectionId: 'conn-allegro',
    paymentMethod: 'online',
    buyerWantsInvoice: false,
    ...overrides,
  };
}

function rule(conditions: SalesDocumentCondition[], overrides: Partial<SalesDocumentRuleFact> = {}): SalesDocumentRuleFact {
  return {
    id: 'rule-1',
    conditions,
    documentKind: 'invoice',
    connectionId: 'conn-issuer',
    effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
    effectiveTo: null,
    ...overrides,
  };
}

function input(overrides: Partial<SalesDocumentRuleEngineInput> = {}): SalesDocumentRuleEngineInput {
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

/** The single condition result of a one-condition rule evaluated against `facts`. */
function read(condition: SalesDocumentCondition, facts: Partial<SalesDocumentOrderFacts>): string {
  const trace = traceSalesDocumentRules(input({ order: order(facts), countryRules: [rule([condition])] }));
  return trace.rules[0].conditions[0].result;
}

describe('traceSalesDocumentRules (#4437)', () => {
  describe('tri-state condition reading', () => {
    it.each<[string, SalesDocumentCondition, Partial<SalesDocumentOrderFacts>, string]>([
      ['sourceConnection in, member', { field: 'sourceConnection', op: 'in', values: ['conn-allegro'] }, {}, 'yes'],
      ['sourceConnection in, non-member', { field: 'sourceConnection', op: 'in', values: ['conn-shop'] }, {}, 'no'],
      ['sourceConnection notIn, non-member', { field: 'sourceConnection', op: 'notIn', values: ['conn-shop'] }, {}, 'yes'],
      ['sourceConnection notIn, member', { field: 'sourceConnection', op: 'notIn', values: ['conn-allegro'] }, {}, 'no'],
      ['sourceConnection in, unknown source', { field: 'sourceConnection', op: 'in', values: ['conn-allegro'] }, { sourceConnectionId: null }, 'unknown'],
      ['sourceConnection notIn, unknown source', { field: 'sourceConnection', op: 'notIn', values: ['conn-shop'] }, { sourceConnectionId: undefined }, 'unknown'],
      ['paymentMethod member', { field: 'paymentMethod', op: 'in', values: ['online', 'cash_on_delivery'] }, {}, 'yes'],
      ['paymentMethod non-member', { field: 'paymentMethod', op: 'in', values: ['bank_transfer'] }, {}, 'no'],
      ['paymentMethod unknown', { field: 'paymentMethod', op: 'in', values: ['online'] }, { paymentMethod: undefined }, 'unknown'],
      ['buyerWantsInvoice equal', { field: 'buyerWantsInvoice', op: 'eq', value: false }, {}, 'yes'],
      ['buyerWantsInvoice different', { field: 'buyerWantsInvoice', op: 'eq', value: true }, {}, 'no'],
      ['buyerWantsInvoice unknown', { field: 'buyerWantsInvoice', op: 'eq', value: true }, { buyerWantsInvoice: undefined }, 'unknown'],
      ['buyerHasTaxId unknown', { field: 'buyerHasTaxId', op: 'eq', value: false }, { buyerHasTaxId: undefined }, 'unknown'],
      ['orderCurrency equal', { field: 'orderCurrency', op: 'eq', value: 'PLN' }, {}, 'yes'],
      ['orderCurrency different', { field: 'orderCurrency', op: 'eq', value: 'EUR' }, {}, 'no'],
      ['orderCountry case-insensitive', { field: 'orderCountry', op: 'eq', value: 'pl' }, {}, 'yes'],
      ['amount in range', { field: 'orderTotalGross', op: 'lt', amount: '450', currency: 'PLN' }, {}, 'yes'],
      ['amount out of range', { field: 'orderTotalGross', op: 'gte', amount: '450', currency: 'PLN' }, {}, 'no'],
    ])('%s reads %s', (_label, condition, facts, expected) => {
      expect(read(condition, facts)).toBe(expected);
    });

    it('reports a currency mismatch as no, with the reason', () => {
      const trace = traceSalesDocumentRules(
        input({
          order: order({ currency: 'EUR' }),
          countryRules: [rule([{ field: 'orderTotalGross', op: 'lt', amount: '450', currency: 'PLN' }])],
        }),
      );
      expect(trace.rules[0].conditions[0]).toEqual({
        index: 0,
        field: 'orderTotalGross',
        result: 'no',
        note: 'currency-mismatch',
      });
    });

    it('reports a net-priced total as unknown, with the reason', () => {
      const trace = traceSalesDocumentRules(
        input({
          order: order({ taxTreatment: undefined }),
          countryRules: [rule([{ field: 'orderTotalGross', op: 'lt', amount: '450', currency: 'PLN' }])],
        }),
      );
      expect(trace.rules[0].conditions[0]).toMatchObject({ result: 'unknown', note: 'net-priced' });
    });

    it('never routes an unknown-source order through a notIn channel rule', () => {
      const facts = order({ sourceConnectionId: null });
      const notIn = rule([{ field: 'sourceConnection', op: 'notIn', values: ['conn-shop'] }]);
      expect(
        evaluateSalesDocumentRules(
          input({
            order: facts,
            countryRules: [notIn],
            countryDefaults: [{ documentKind: 'fiscal-receipt', connectionId: 'conn-default' }],
          }),
        ),
      ).toEqual({ kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'conn-default' });
    });

    it('reads every condition of a rule, not only up to the first miss', () => {
      const trace = traceSalesDocumentRules(
        input({
          countryRules: [
            rule([
              { field: 'buyerHasTaxId', op: 'eq', value: true },
              { field: 'paymentMethod', op: 'in', values: ['online'] },
            ]),
          ],
        }),
      );
      expect(trace.rules[0].conditions.map((c) => c.result)).toEqual(['no', 'yes']);
      expect(trace.rules[0].matched).toBe(false);
    });

    it('marks a rule outside its window as not in force and not matched', () => {
      const trace = traceSalesDocumentRules(
        input({
          countryRules: [
            rule([{ field: 'buyerHasTaxId', op: 'eq', value: false }], {
              effectiveFrom: new Date('2030-01-01T00:00:00.000Z'),
            }),
          ],
        }),
      );
      expect(trace.rules[0]).toMatchObject({ inForce: false, matched: false });
    });
  });

  describe('tiers', () => {
    const matching = rule([{ field: 'buyerHasTaxId', op: 'eq', value: false }]);

    it('rule: one country rule matched, Rest of world skipped', () => {
      const trace = traceSalesDocumentRules(input({ countryRules: [matching] }));
      expect(trace).toMatchObject({ tier: 'rule', restOfWorldSkipped: true });
      expect(trace.decision).toMatchObject({ kind: 'route', ruleId: 'rule-1' });
      expect(trace.rules).toHaveLength(1);
      expect(trace.rules[0]).toMatchObject({ ruleId: 'rule-1', scope: 'country', matched: true });
    });

    it('default: no country rule matched, the country default decided', () => {
      const trace = traceSalesDocumentRules(
        input({
          countryRules: [rule([{ field: 'buyerHasTaxId', op: 'eq', value: true }])],
          countryDefaults: [{ documentKind: 'fiscal-receipt', connectionId: 'conn-default' }],
        }),
      );
      expect(trace).toMatchObject({ tier: 'default', restOfWorldSkipped: true });
    });

    it('world: the country carries nothing, a Rest of world rule decided', () => {
      const trace = traceSalesDocumentRules(input({ restOfWorldRules: [matching] }));
      expect(trace).toMatchObject({ tier: 'world', restOfWorldSkipped: false });
      expect(trace.rules[0].scope).toBe('rest-of-world');
    });

    it('world: the country carries nothing, the Rest of world default decided', () => {
      const trace = traceSalesDocumentRules(
        input({ restOfWorldDefaults: [{ documentKind: 'invoice', connectionId: 'conn-world' }] }),
      );
      expect(trace).toMatchObject({ tier: 'world', restOfWorldSkipped: false, rules: [] });
    });

    it('world: an order with no delivery country (`*`) is decided by Rest of world alone', () => {
      // The service hands the '*' rows in as BOTH scopes for such an order;
      // evaluating them twice would trace the rule twice and report it as a
      // country decision.
      const worldDefault = { documentKind: 'invoice', connectionId: 'conn-world' };
      const trace = traceSalesDocumentRules(
        input({
          order: order({ country: '*' }),
          countryRules: [matching],
          countryDefaults: [worldDefault],
          restOfWorldRules: [matching],
          restOfWorldDefaults: [worldDefault],
        }),
      );
      expect(trace).toMatchObject({ tier: 'world', restOfWorldSkipped: false });
      expect(trace.rules).toHaveLength(1);
      expect(trace.rules[0].scope).toBe('rest-of-world');
    });

    it('held-two: two rules matched', () => {
      const trace = traceSalesDocumentRules(
        input({ countryRules: [matching, { ...matching, id: 'rule-2' }] }),
      );
      expect(trace).toMatchObject({
        tier: 'held-two',
        restOfWorldSkipped: true,
        decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' },
      });
      expect(trace.rules.filter((r) => r.matched)).toHaveLength(2);
    });

    // #4507: no last row reads `inherit`, so Rest of world decides.
    it('world: the country has rules but no last row and nothing matched', () => {
      const trace = traceSalesDocumentRules(
        input({
          countryRules: [rule([{ field: 'buyerHasTaxId', op: 'eq', value: true }])],
          restOfWorldDefaults: [{ documentKind: 'invoice', connectionId: 'conn-world' }],
        }),
      );
      expect(trace).toMatchObject({
        tier: 'world',
        restOfWorldSkipped: false,
        decision: { kind: 'route', connectionId: 'conn-world' },
      });
    });

    it('held-none: the country last row is hold and nothing matched', () => {
      const trace = traceSalesDocumentRules(
        input({
          countryRules: [rule([{ field: 'buyerHasTaxId', op: 'eq', value: true }])],
          countryDefaults: [{ mode: 'hold', documentKind: null, connectionId: null }],
          restOfWorldDefaults: [{ documentKind: 'invoice', connectionId: 'conn-world' }],
        }),
      );
      expect(trace).toMatchObject({
        tier: 'held-none',
        restOfWorldSkipped: true,
        decision: { kind: 'unresolved', reason: 'country-set-to-hold' },
      });
    });

    it('held-none: nothing configured anywhere, Rest of world consulted', () => {
      const trace = traceSalesDocumentRules(input());
      expect(trace).toMatchObject({
        tier: 'held-none',
        restOfWorldSkipped: false,
        decision: { kind: 'unresolved', reason: 'no-configuration-for-country' },
      });
    });
  });

  describe('the choice made for the selling account (ADR-093)', () => {
    const decide = (
      facts: Partial<SalesDocumentOrderFacts>,
      overrides: Partial<SalesDocumentRuleEngineInput> = {},
    ): SalesDocumentRoutingTrace => traceSalesDocumentRules(input({ ...overrides, order: order(facts) }));
    const countryDefault = {
      mode: 'document' as const,
      documentKind: 'invoice',
      connectionId: 'conn-country',
    };

    it('should issue where no country is set up', () => {
      expect(decide({ accountIssuers: { invoice: 'conn-mine' } })).toMatchObject({
        tier: 'account',
        decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-mine' },
      });
    });

    it('should win over the last row of a country and lose to a rule', () => {
      const chosen = { accountIssuers: { invoice: 'conn-mine' } };
      expect(decide(chosen, { countryDefaults: [countryDefault] }).decision).toMatchObject({
        connectionId: 'conn-mine',
      });
      expect(decide(chosen, { countryRules: [rule([])] })).toMatchObject({
        tier: 'rule',
        decision: { connectionId: 'conn-issuer' },
      });
    });

    it.each([
      ['two rules match', { countryRules: [rule([]), rule([], { id: 'rule-2' })] }, {}],
      [
        'a rule about the amount cannot read a net total',
        {
          countryRules: [rule([{ field: 'orderTotalGross', op: 'lt', amount: '450', currency: 'PLN' }])],
        },
        { taxTreatment: undefined },
      ],
      [
        'the country is set to hold',
        { countryDefaults: [{ ...countryDefault, mode: 'hold' as const, documentKind: null, connectionId: null }] },
        {},
      ],
    ])('should not let an order through when %s', (_when, overrides, facts) => {
      const without = decide(facts, overrides);
      const withChoice = decide({ ...facts, accountIssuers: { invoice: 'conn-mine' } }, overrides);
      expect(without.decision.kind).toBe('unresolved');
      expect(withChoice).toEqual(without);
    });

    it.each([
      ['a buyer with a tax id', { buyerHasTaxId: true }, 'invoice'],
      ['a buyer who asked for an invoice', { buyerWantsInvoice: true }, 'invoice'],
      ['anybody else', {}, 'fiscal-receipt'],
    ])('should pick between an invoice and a receipt for %s', (_who, facts, documentKind) => {
      const accountIssuers = { invoice: 'conn-inv', receipt: 'conn-rec' };
      expect(decide({ ...facts, accountIssuers }).decision).toMatchObject({ documentKind });
    });

    it('should issue nothing when that was chosen, and change nothing when nobody chose', () => {
      expect(decide({ accountIssuers: { invoice: null, receipt: null } }).decision).toEqual({
        kind: 'unresolved',
        reason: 'account-without-documents',
      });
      expect(decide({}).tier).toBe('held-none');
    });
  });
});
