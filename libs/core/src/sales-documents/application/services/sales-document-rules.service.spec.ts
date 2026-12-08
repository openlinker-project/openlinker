/**
 * SalesDocumentRulesService — unit spec (#2170, #2186)
 *
 * Focused on the write-path conflict guard, threshold-ref validation, the
 * countries-listing merge, and the acknowledgment lifecycle —
 * `evaluateSalesDocumentRules` (the pure resolver `resolveRouting` delegates
 * to) has its own dedicated spec. Repositories are mocked ports, per
 * `docs/engineering-standards.md § Mocking Ports`.
 *
 * @module libs/core/src/sales-documents/application/services
 */
import { SalesDocumentRulesService } from './sales-document-rules.service';
import type { SalesDocumentRuleRepositoryPort } from '../../domain/ports/sales-document-rule-repository.port';
import type { SalesDocumentCountryDefaultRepositoryPort } from '../../domain/ports/sales-document-country-default-repository.port';
import type { SalesDocumentThresholdRepositoryPort } from '../../domain/ports/sales-document-threshold-repository.port';
import type { SalesDocumentCountryAcknowledgmentRepositoryPort } from '../../domain/ports/sales-document-country-acknowledgment-repository.port';
import { SalesDocumentRule } from '../../domain/entities/sales-document-rule.entity';
import { SalesDocumentCountryDefault } from '../../domain/entities/sales-document-country-default.entity';
import { SalesDocumentCountryAcknowledgment } from '../../domain/entities/sales-document-country-acknowledgment.entity';
import { SalesDocumentRuleConflictException } from '../../domain/exceptions/sales-document-rule-conflict.exception';
import { SalesDocumentInvalidConditionException } from '../../domain/exceptions/sales-document-invalid-condition.exception';
import { SalesDocumentCountryAlreadyConfiguredException } from '../../domain/exceptions/sales-document-country-already-configured.exception';
import { SalesDocumentRuleOverlapException } from '../../domain/exceptions/sales-document-rule-overlap.exception';
import { SalesDocumentRuleNotFoundException } from '../../domain/exceptions/sales-document-rule-not-found.exception';
import { computeSalesDocumentConditionsHash } from '../../domain/types/sales-document-condition.types';
import type { SalesDocumentRuleInput } from '../../domain/types/sales-document-rule-write.types';
import type { SalesDocumentOrderFacts } from '../../domain/types/sales-document-order-facts.types';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
  type SalesDocumentDryRunCandidate,
} from '../../domain/types/sales-document-dry-run.types';

function makeRuleRepo(): jest.Mocked<SalesDocumentRuleRepositoryPort> {
  return {
    findById: jest.fn(),
    // No peers unless a case says otherwise: an active create reads them for the overlap gate.
    findByCountry: jest.fn().mockResolvedValue([]),
    findByCountries: jest.fn(),
    findByIds: jest.fn(),
    findByCountryAndConditionsHash: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    countRulesByCountry: jest.fn(),
  };
}

function makeCountryDefaultRepo(): jest.Mocked<SalesDocumentCountryDefaultRepositoryPort> {
  return {
    findById: jest.fn(),
    findByCountry: jest.fn(),
    findByCountries: jest.fn(),
    findAll: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
  };
}

function makeThresholdRepo(): jest.Mocked<SalesDocumentThresholdRepositoryPort> {
  return {
    findAll: jest.fn(),
    findByRef: jest.fn(),
    findByRefs: jest.fn(),
    create: jest.fn(),
  };
}

function makeAcknowledgmentRepo(): jest.Mocked<SalesDocumentCountryAcknowledgmentRepositoryPort> {
  return {
    findAll: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
  };
}

function countryDefault(overrides: {
  country: string;
  documentKind: string;
  connectionId: string;
}): SalesDocumentCountryDefault {
  return new SalesDocumentCountryDefault(
    `default-${overrides.country}-${overrides.documentKind}`,
    overrides.country,
    overrides.documentKind,
    overrides.connectionId,
    new Date(),
    new Date()
  );
}

function existingRule(): SalesDocumentRule {
  return new SalesDocumentRule(
    'existing-rule-id',
    'PL',
    [{ field: 'buyerHasTaxId', op: 'eq', value: false }],
    'hash-abc',
    'fiscal-receipt',
    'conn-receipt-only',
    new Date('2020-01-01'),
    null,
    null,
    new Date(),
    new Date()
  );
}

function baseInput(overrides: Partial<SalesDocumentRuleInput> = {}): SalesDocumentRuleInput {
  return {
    country: 'PL',
    conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }],
    documentKind: 'fiscal-receipt',
    connectionId: 'conn-new',
    effectiveFrom: new Date('2020-01-01'),
    effectiveTo: null,
    provenance: null,
    ...overrides,
  };
}

describe('SalesDocumentRulesService (#2170, #2186)', () => {
  let ruleRepo: jest.Mocked<SalesDocumentRuleRepositoryPort>;
  let countryDefaultRepo: jest.Mocked<SalesDocumentCountryDefaultRepositoryPort>;
  let thresholdRepo: jest.Mocked<SalesDocumentThresholdRepositoryPort>;
  let acknowledgmentRepo: jest.Mocked<SalesDocumentCountryAcknowledgmentRepositoryPort>;
  let service: SalesDocumentRulesService;

  beforeEach(() => {
    ruleRepo = makeRuleRepo();
    countryDefaultRepo = makeCountryDefaultRepo();
    thresholdRepo = makeThresholdRepo();
    acknowledgmentRepo = makeAcknowledgmentRepo();
    service = new SalesDocumentRulesService(
      ruleRepo,
      countryDefaultRepo,
      thresholdRepo,
      acknowledgmentRepo
    );
  });

  describe('rule lifecycle (#4488)', () => {
    function rule(
      id: string,
      status: 'draft' | 'active',
      connectionId = 'conn-a',
      conditions: SalesDocumentRule['conditions'] = [{ field: 'buyerHasTaxId', op: 'eq', value: false }]
    ): SalesDocumentRule {
      return new SalesDocumentRule(
        id,
        'PL',
        conditions,
        computeSalesDocumentConditionsHash(conditions),
        'fiscal-receipt',
        connectionId,
        new Date('2020-01-01'),
        null,
        null,
        new Date(),
        new Date(),
        status
      );
    }

    beforeEach(() => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([]);
      ruleRepo.update.mockImplementation((id, write) =>
        Promise.resolve(rule(id, write.status, write.connectionId, write.conditions))
      );
    });

    it('should save a colliding rule as a draft without meeting the conflict guard', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([existingRule()]);
      ruleRepo.create.mockResolvedValue(rule('new', 'draft'));

      await service.createRule(baseInput({ status: 'draft' }));

      expect(ruleRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'draft' }));
      expect(ruleRepo.findByCountryAndConditionsHash).not.toHaveBeenCalled();
    });

    it('should create an active rule when no status is given', async () => {
      ruleRepo.create.mockResolvedValue(rule('new', 'active'));
      await service.createRule(baseInput());
      expect(ruleRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }));
    });

    it('should refuse to create an ACTIVE rule that overlaps an active one, as enable would', async () => {
      ruleRepo.findByCountry.mockResolvedValue([rule('active-1', 'active')]);

      const error = await service.createRule(baseInput()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SalesDocumentRuleOverlapException);
      expect((error as SalesDocumentRuleOverlapException).ruleId).toBeNull();
      expect((error as SalesDocumentRuleOverlapException).overlapsWith).toEqual(['active-1']);
      expect(ruleRepo.create).not.toHaveBeenCalled();
    });

    it('should save the same overlapping rule as a draft', async () => {
      ruleRepo.findByCountry.mockResolvedValue([rule('active-1', 'active')]);
      ruleRepo.create.mockResolvedValue(rule('new', 'draft'));

      await expect(service.createRule(baseInput({ status: 'draft' }))).resolves.toMatchObject({ status: 'draft' });
    });

    it('should refuse to enable a draft while it collides, naming the active rival', async () => {
      ruleRepo.findById.mockResolvedValue(rule('draft-1', 'draft', 'conn-b'));
      ruleRepo.findByCountry.mockResolvedValue([rule('draft-1', 'draft', 'conn-b'), rule('active-1', 'active')]);

      const error = await service.enableRule('draft-1').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SalesDocumentRuleOverlapException);
      expect((error as SalesDocumentRuleOverlapException).overlapsWith).toEqual(['active-1']);
      expect(ruleRepo.update).not.toHaveBeenCalled();
    });

    it('should enable a draft once nothing active collides', async () => {
      ruleRepo.findById.mockResolvedValue(rule('draft-1', 'draft', 'conn-b'));
      ruleRepo.findByCountry.mockResolvedValue([
        rule('draft-1', 'draft', 'conn-b'),
        rule('other-draft', 'draft'),
      ]);

      const enabled = await service.enableRule('draft-1');

      expect(enabled.status).toBe('active');
      expect(ruleRepo.update).toHaveBeenCalledWith('draft-1', expect.objectContaining({ status: 'active' }));
    });

    it('should disable an active rule back to draft', async () => {
      ruleRepo.findById.mockResolvedValue(rule('active-1', 'active'));

      const disabled = await service.disableRule('active-1');

      expect(disabled.status).toBe('draft');
      expect(ruleRepo.update).toHaveBeenCalledWith('active-1', expect.objectContaining({ status: 'draft' }));
    });

    it('should re-check collisions on an edit of an active rule, ignoring the rule itself', async () => {
      ruleRepo.findById.mockResolvedValue(rule('active-1', 'active'));
      ruleRepo.findByCountry.mockResolvedValue([rule('active-1', 'active'), rule('active-2', 'active', 'conn-c', [])]);

      await expect(
        service.updateRule('active-1', { connectionId: 'conn-z' })
      ).rejects.toBeInstanceOf(SalesDocumentRuleOverlapException);

      ruleRepo.findByCountry.mockResolvedValue([rule('active-1', 'active')]);
      await expect(service.updateRule('active-1', { connectionId: 'conn-z' })).resolves.toMatchObject({
        connectionId: 'conn-z',
      });
    });

    it('should let a draft be edited into a colliding shape', async () => {
      ruleRepo.findById.mockResolvedValue(rule('draft-1', 'draft'));
      ruleRepo.findByCountry.mockResolvedValue([rule('active-2', 'active', 'conn-c', [])]);

      await expect(service.updateRule('draft-1', { conditions: [] })).resolves.toBeDefined();
      expect(ruleRepo.findByCountry).not.toHaveBeenCalled();
    });

    it('should recompute the hash and validate conditions on an edit', async () => {
      ruleRepo.findById.mockResolvedValue(rule('draft-1', 'draft'));
      await expect(
        service.updateRule('draft-1', { conditions: [{ field: 'nope' }] as never })
      ).rejects.toBeInstanceOf(SalesDocumentInvalidConditionException);

      await service.updateRule('draft-1', { conditions: [] });
      expect(ruleRepo.update).toHaveBeenLastCalledWith(
        'draft-1',
        expect.objectContaining({ conditionsHash: computeSalesDocumentConditionsHash([]) })
      );
    });

    it('should 404 an edit of an unknown rule', async () => {
      ruleRepo.findById.mockResolvedValue(null);
      await expect(service.updateRule('nope', {})).rejects.toBeInstanceOf(
        SalesDocumentRuleNotFoundException
      );
    });

    it('should report overlapsWith for drafts and active rules, never against a draft', async () => {
      const draft = rule('draft-1', 'draft', 'conn-b');
      const active = rule('active-1', 'active');
      const otherDraft = rule('draft-2', 'draft', 'conn-c');
      ruleRepo.findByCountries.mockResolvedValue([draft, active, otherDraft]);

      const overlaps = await service.findOverlapsWith([draft, active]);

      expect(overlaps.get('draft-1')).toEqual(['active-1']);
      expect(overlaps.get('active-1')).toEqual([]);
    });

    it('should not report a draft as a rival in the overlap check', async () => {
      ruleRepo.findByCountry.mockResolvedValue([rule('draft-1', 'draft')]);

      const verdict = await service.detectRuleOverlap({
        country: 'PL',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }],
        effectiveFrom: new Date('2020-01-01'),
        effectiveTo: null,
      });

      expect(verdict.overlapping).toEqual([]);
    });

    it('should fold a preview candidate into the batched TRACE too (the method the resolve delegates to)', async () => {
      ruleRepo.findByCountries.mockResolvedValue([]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);

      const [trace] = await service.traceRoutingBatch(
        [{ country: 'PL', totalGross: 10, currency: 'PLN', buyerHasTaxId: false }],
        new Date('2026-01-01'),
        {
          country: 'PL',
          conditions: [],
          documentKind: 'invoice',
          connectionId: 'conn-new',
          effectiveFrom: new Date('2020-01-01'),
          effectiveTo: null,
        },
      );

      expect(trace.decision).toMatchObject({ kind: 'route', ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID });
    });

    it('should fold a preview candidate into the batched resolve, replacing the rule it edits', async () => {
      ruleRepo.findByCountries.mockResolvedValue([rule('active-1', 'active')]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);
      const order: SalesDocumentOrderFacts = {
        country: 'PL',
        totalGross: 10,
        currency: 'PLN',
        buyerHasTaxId: false,
      };

      const [decision] = await service.resolveRoutingBatch([order], new Date('2026-01-01'), {
        country: 'pl',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }],
        documentKind: 'invoice',
        connectionId: 'conn-new',
        effectiveFrom: new Date('2020-01-01'),
        effectiveTo: null,
        excludeRuleId: 'active-1',
      });

      expect(decision).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-new',
        ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
      });
    });
  });

  describe('last row and candidate sets (#4507)', () => {
    const order: SalesDocumentOrderFacts = {
      country: 'PL',
      totalGross: 10,
      currency: 'PLN',
      taxTreatment: 'inclusive',
      buyerHasTaxId: true,
    };

    it('should refuse a document last row with no connection, naming the field', async () => {
      await expect(
        service.upsertCountryDefault({ country: 'PL', mode: 'document', documentKind: 'invoice', connectionId: null })
      ).rejects.toMatchObject({ field: 'connectionId', rule: 'required-for-document' });
      expect(countryDefaultRepo.upsert).not.toHaveBeenCalled();
    });

    it('should refuse a hold last row that names a connection', async () => {
      await expect(
        service.upsertCountryDefault({ country: 'PL', mode: 'hold', connectionId: 'conn-1' })
      ).rejects.toMatchObject({ field: 'connectionId', rule: 'not-allowed-for-mode' });
    });

    it('should refuse inherit on Rest of world, which has nothing to inherit from', async () => {
      await expect(service.upsertCountryDefault({ country: '*', mode: 'inherit' })).rejects.toMatchObject({
        field: 'mode',
        rule: 'inherit-not-allowed-for-rest-of-world',
      });
    });

    it('should write a hold last row', async () => {
      countryDefaultRepo.upsert.mockResolvedValue(
        new SalesDocumentCountryDefault('d-1', 'PL', null, null, new Date(), new Date(), 'hold')
      );
      await service.upsertCountryDefault({ country: 'pl', mode: 'hold' });
      expect(countryDefaultRepo.upsert).toHaveBeenCalledWith({ country: 'PL', mode: 'hold' });
    });

    it('should fold a candidate set and its last row into the batched trace, keeping the active rules', async () => {
      ruleRepo.findByCountries.mockResolvedValue([existingRule()]);
      countryDefaultRepo.findByCountries.mockResolvedValue([
        countryDefault({ country: 'PL', documentKind: 'invoice', connectionId: 'conn-stored' }),
      ]);

      const [trace] = await service.traceRoutingBatch([order], new Date('2026-01-01'), {
        country: 'pl',
        rules: [
          {
            conditions: [{ field: 'orderCurrency', op: 'eq', value: 'EUR' }],
            documentKind: 'fiscal-receipt',
            connectionId: 'conn-candidate',
          },
        ],
        lastRow: { mode: 'hold', documentKind: null, connectionId: null },
      });

      // The active rule matches no buyer with a tax id, the candidate matches
      // no PLN order, and the candidate last row replaces the stored default.
      expect(trace.decision).toEqual({ kind: 'unresolved', reason: 'country-set-to-hold' });
    });

    it('should report two rules matching when a candidate collides with an active rule', async () => {
      const taxIdRule = new SalesDocumentRule(
        'active-1',
        'PL',
        [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        'hash-tax-id',
        'invoice',
        'conn-a',
        new Date('2020-01-01'),
        null,
        null,
        new Date(),
        new Date()
      );
      ruleRepo.findByCountries.mockResolvedValue([taxIdRule]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);

      const [decision] = await service.resolveRoutingBatch([order], new Date('2026-01-01'), {
        country: 'PL',
        rules: [
          { conditions: [{ field: 'orderCurrency', op: 'eq', value: 'PLN' }], documentKind: 'invoice', connectionId: 'c' },
        ],
        lastRow: null,
      });

      expect(decision).toEqual({ kind: 'unresolved', reason: 'conflicting-rules-equal-priority' });
    });
  });

  describe('createRule — conflict guard', () => {
    it('should reject a same-country/same-conditionsHash/different-connection rule with an overlapping effective range', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([existingRule()]);

      await expect(service.createRule(baseInput())).rejects.toBeInstanceOf(
        SalesDocumentRuleConflictException
      );
      expect(ruleRepo.create).not.toHaveBeenCalled();
    });

    it('should allow the SAME connection to re-share conditions (not a conflict)', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([existingRule()]);
      ruleRepo.create.mockResolvedValue(existingRule());

      await expect(
        service.createRule(baseInput({ connectionId: 'conn-receipt-only' }))
      ).resolves.toBeDefined();
    });

    it('should allow a different connection when the effective ranges do NOT overlap', async () => {
      const nonOverlapping = existingRule();
      // existing runs 2020-01-01 to null (open-ended) — a real non-overlap
      // needs the existing rule to have a closed end date before the new one starts.
      const closedExisting = new SalesDocumentRule(
        nonOverlapping.id,
        nonOverlapping.country,
        nonOverlapping.conditions,
        nonOverlapping.conditionsHash,
        nonOverlapping.documentKind,
        nonOverlapping.connectionId,
        new Date('2020-01-01'),
        new Date('2025-12-31'),
        null,
        new Date(),
        new Date()
      );
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([closedExisting]);
      ruleRepo.create.mockResolvedValue(closedExisting);

      await expect(
        service.createRule(baseInput({ effectiveFrom: new Date('2026-01-01') }))
      ).resolves.toBeDefined();
    });
  });

  // #3189 replaced threshold-ref validation: an `orderTotalGross` condition
  // carries its own amount and currency now, so there is no ref to resolve and
  // the guard that matters is the SHAPE check. It matters for the same reason
  // the ref check did - a condition the engine cannot narrow reads as "this
  // rule never matches", with nothing said to the operator, so it has to be
  // refused at authoring time.
  describe('createRule — inline amount validation (#3189)', () => {
    it('should reject an orderTotalGross condition whose amount is not a decimal string', async () => {
      const input = baseInput({
        conditions: [
          { field: 'orderTotalGross', op: 'lt', amount: '450 PLN', currency: 'PLN' } as never,
        ],
      });

      await expect(service.createRule(input)).rejects.toBeInstanceOf(
        SalesDocumentInvalidConditionException
      );
      expect(ruleRepo.findByCountryAndConditionsHash).not.toHaveBeenCalled();
      expect(ruleRepo.create).not.toHaveBeenCalled();
    });

    it('should reject an orderTotalGross condition whose currency is not an ISO code', async () => {
      const input = baseInput({
        conditions: [
          { field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'zloty' } as never,
        ],
      });

      await expect(service.createRule(input)).rejects.toBeInstanceOf(
        SalesDocumentInvalidConditionException
      );
      expect(ruleRepo.create).not.toHaveBeenCalled();
    });

    it('should proceed on a well-formed inline amount', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([]);
      ruleRepo.create.mockResolvedValue(existingRule());

      const input = baseInput({
        conditions: [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }],
      });

      await expect(service.createRule(input)).resolves.toBeDefined();
    });

    // The threshold table is no longer read on the evaluation or the write
    // path; asserted so a re-introduced lookup is a failing test rather than a
    // quiet re-coupling.
    it('should not consult the threshold repository at all', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([]);
      ruleRepo.create.mockResolvedValue(existingRule());

      await service.createRule(
        baseInput({
          conditions: [{ field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' }],
        })
      );

      expect(thresholdRepo.findByRefs).not.toHaveBeenCalled();
    });
  });

  describe('deleteRule', () => {
    it('should delete an existing rule and return it, so its country can be re-decided', async () => {
      const existing = existingRule();
      ruleRepo.findById.mockResolvedValue(existing);
      await expect(service.deleteRule('existing-rule-id')).resolves.toBe(existing);
      expect(ruleRepo.delete).toHaveBeenCalledWith('existing-rule-id');
    });

    it('should throw when the rule does not exist', async () => {
      ruleRepo.findById.mockResolvedValue(null);
      await expect(service.deleteRule('missing')).rejects.toThrow();
      expect(ruleRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe('getRulesByIds (#3186)', () => {
    it('should pass through to the repository unchanged', async () => {
      const rule = existingRule();
      ruleRepo.findByIds.mockResolvedValue([rule]);

      await expect(service.getRulesByIds(['existing-rule-id'])).resolves.toEqual([rule]);
      expect(ruleRepo.findByIds).toHaveBeenCalledWith(['existing-rule-id']);
    });
  });

  describe('resolveRoutingBatch (#2516)', () => {
    const facts = (country: string): SalesDocumentOrderFacts => ({
      country,
      totalGross: 100,
      currency: 'PLN',
      buyerHasTaxId: undefined,
    });

    it('should return no decisions and read nothing for an empty batch', async () => {
      await expect(service.resolveRoutingBatch([])).resolves.toEqual([]);
      expect(ruleRepo.findByCountries).not.toHaveBeenCalled();
      expect(countryDefaultRepo.findByCountries).not.toHaveBeenCalled();
      expect(thresholdRepo.findAll).not.toHaveBeenCalled();
    });

    it('should read each store once for the whole batch, whatever its size', async () => {
      ruleRepo.findByCountries.mockResolvedValue([]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);
      thresholdRepo.findAll.mockResolvedValue([]);

      const batch = Array.from({ length: 40 }, (_, index) => facts(index % 2 === 0 ? 'PL' : 'DE'));
      const decisions = await service.resolveRoutingBatch(batch);

      expect(decisions).toHaveLength(40);
      expect(ruleRepo.findByCountries).toHaveBeenCalledTimes(1);
      expect(countryDefaultRepo.findByCountries).toHaveBeenCalledTimes(1);
      // #3189: the batch reads rules and defaults only - an `orderTotalGross`
      // condition carries its own amount, so the threshold store is not on the
      // evaluation path at all. Asserted as an absence so a re-introduced read
      // fails here rather than quietly adding a query per batch.
      expect(thresholdRepo.findAll).not.toHaveBeenCalled();
    });

    it('should keep each order trace, whose decision is the batch decision (#4489)', async () => {
      ruleRepo.findByCountries.mockResolvedValue([]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);

      const batch = [facts('PL'), facts('DE')];
      const [traces, decisions] = await Promise.all([
        service.traceRoutingBatch(batch),
        service.resolveRoutingBatch(batch),
      ]);

      expect(traces).toHaveLength(2);
      expect(traces.map((trace) => trace.decision)).toEqual(decisions);
      expect(traces[0]).toEqual(expect.objectContaining({ tier: 'held-none', rules: [] }));
    });

    it('should load the distinct countries plus Rest of world', async () => {
      ruleRepo.findByCountries.mockResolvedValue([]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);
      thresholdRepo.findAll.mockResolvedValue([]);

      await service.resolveRoutingBatch([facts('PL'), facts('PL'), facts('DE')]);

      expect(ruleRepo.findByCountries).toHaveBeenCalledWith(['PL', 'DE', '*']);
      expect(countryDefaultRepo.findByCountries).toHaveBeenCalledWith(['PL', 'DE', '*']);
    });

    it('should resolve each order against its OWN country configuration', async () => {
      ruleRepo.findByCountries.mockResolvedValue([]);
      countryDefaultRepo.findByCountries.mockResolvedValue([
        countryDefault({ country: 'PL', documentKind: 'fiscal-receipt', connectionId: 'conn-pl' }),
      ]);
      thresholdRepo.findAll.mockResolvedValue([]);

      const decisions = await service.resolveRoutingBatch([facts('PL'), facts('DE')]);

      expect(decisions[0]).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-pl',
      });
      expect(decisions[1]).toEqual({
        kind: 'unresolved',
        reason: 'no-configuration-for-country',
      });
    });

    it('should apply a Rest of world default to a country carrying no configuration of its own', async () => {
      ruleRepo.findByCountries.mockResolvedValue([]);
      countryDefaultRepo.findByCountries.mockResolvedValue([
        countryDefault({ country: '*', documentKind: 'invoice', connectionId: 'conn-row' }),
      ]);
      thresholdRepo.findAll.mockResolvedValue([]);

      const [decision] = await service.resolveRoutingBatch([facts('DE')]);

      expect(decision).toEqual({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-row',
      });
    });
  });

  describe('dryRunRule (#3191)', () => {
    const sampleOrder = (overrides: Partial<SalesDocumentOrderFacts> = {}): SalesDocumentOrderFacts => ({
      country: 'PL',
      totalGross: 100,
      currency: 'PLN',
      buyerHasTaxId: undefined,
      ...overrides,
    });

    const candidate = (
      overrides: Partial<SalesDocumentDryRunCandidate> = {},
    ): SalesDocumentDryRunCandidate => ({
      country: 'PL',
      conditions: [{ field: 'orderCountry', op: 'eq', value: 'PL' }],
      documentKind: 'fiscal-receipt',
      connectionId: 'conn-candidate',
      ...overrides,
    });

    it('should fold the candidate into the order`s own country scope and report it matched via the sentinel ruleId', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);

      const { decision } = await service.dryRunRule(candidate(), sampleOrder());

      expect(decision).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-candidate',
        ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
      });
    });

    it('should NOT fold the candidate into evaluation when its scope differs from the sample order`s own country', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);

      // Candidate is scoped to PL, sample order delivers to DE — once saved
      // this candidate would never be considered for a DE order either.
      const { decision } = await service.dryRunRule(candidate({ country: 'PL' }), sampleOrder({ country: 'DE' }));

      expect(decision).toEqual({ kind: 'unresolved', reason: 'no-configuration-for-country' });
    });

    it('should fold a `★ Rest of world`-scoped candidate into the rest-of-world tier', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);

      const { decision } = await service.dryRunRule(
        candidate({ country: '*', conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }] }),
        sampleOrder({ country: 'DE', buyerHasTaxId: true }),
      );

      expect(decision).toEqual({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-candidate',
        ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
      });
    });

    it('should evaluate the SAME persisted rules a real order would (existing rule for the country plus Rest of world)', async () => {
      ruleRepo.findByCountry.mockImplementation((country) =>
        Promise.resolve(country === 'PL' ? [existingRule()] : []),
      );
      countryDefaultRepo.findByCountry.mockResolvedValue([]);

      // A candidate that could never match this sample order (wrong tax-id
      // assertion) leaves the already-saved PL rule free to win on its own.
      const { decision } = await service.dryRunRule(
        candidate({ conditions: [{ field: 'orderCountry', op: 'eq', value: 'DE' }] }),
        sampleOrder({ buyerHasTaxId: false }),
      );

      expect(decision).toEqual({
        kind: 'route',
        documentKind: existingRule().documentKind,
        connectionId: existingRule().connectionId,
        ruleId: existingRule().id,
      });
    });

    it('should reject a malformed condition before ever reading a repository', async () => {
      await expect(
        service.dryRunRule(
          candidate({ conditions: [{ field: 'orderTotalGross', op: 'lt', amount: 'not-a-number', currency: 'PLN' }] }),
          sampleOrder(),
        ),
      ).rejects.toBeInstanceOf(SalesDocumentInvalidConditionException);
      expect(ruleRepo.findByCountry).not.toHaveBeenCalled();
    });

    it('should persist NOTHING, however the candidate resolves, even across repeated calls', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);

      await service.dryRunRule(candidate(), sampleOrder());
      await service.dryRunRule(candidate(), sampleOrder());
      await service.dryRunRule(candidate({ country: 'DE' }), sampleOrder({ country: 'DE' }));

      expect(ruleRepo.create).not.toHaveBeenCalled();
      expect(ruleRepo.delete).not.toHaveBeenCalled();
      expect(countryDefaultRepo.upsert).not.toHaveBeenCalled();
      expect(countryDefaultRepo.delete).not.toHaveBeenCalled();
      expect(acknowledgmentRepo.upsert).not.toHaveBeenCalled();
      expect(acknowledgmentRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe('listConfiguredCountries (#2186)', () => {
    it('should return a country with a rule count only (no defaults, no acknowledgment)', async () => {
      ruleRepo.countRulesByCountry.mockResolvedValue(new Map([['PL', 3]]));
      countryDefaultRepo.findAll.mockResolvedValue([]);
      acknowledgmentRepo.findAll.mockResolvedValue([]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: 'PL',
          ruleCount: 3,
          invoiceDefaultConnectionId: null,
          receiptDefaultConnectionId: null,
          acknowledgedNoDocumentAt: null,
        },
      ]);
    });

    it('should return a country with defaults only (no rules, no acknowledgment), keeping both document kinds distinct', async () => {
      ruleRepo.countRulesByCountry.mockResolvedValue(new Map());
      countryDefaultRepo.findAll.mockResolvedValue([
        countryDefault({ country: 'DE', documentKind: 'invoice', connectionId: 'conn-invoice' }),
        countryDefault({
          country: 'DE',
          documentKind: 'fiscal-receipt',
          connectionId: 'conn-receipt',
        }),
      ]);
      acknowledgmentRepo.findAll.mockResolvedValue([]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: 'DE',
          ruleCount: 0,
          invoiceDefaultConnectionId: 'conn-invoice',
          receiptDefaultConnectionId: 'conn-receipt',
          acknowledgedNoDocumentAt: null,
          lastRowMode: 'document',
        },
      ]);
    });

    it('should merge rules AND defaults for the same country into one row', async () => {
      ruleRepo.countRulesByCountry.mockResolvedValue(new Map([['FR', 2]]));
      countryDefaultRepo.findAll.mockResolvedValue([
        countryDefault({ country: 'FR', documentKind: 'invoice', connectionId: 'conn-fr' }),
      ]);
      acknowledgmentRepo.findAll.mockResolvedValue([]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: 'FR',
          ruleCount: 2,
          invoiceDefaultConnectionId: 'conn-fr',
          receiptDefaultConnectionId: null,
          acknowledgedNoDocumentAt: null,
          lastRowMode: 'document',
        },
      ]);
    });

    it('should include an acknowledged country with no rules and no defaults, reporting the acknowledgment timestamp', async () => {
      const acknowledgedAt = new Date('2026-01-15T00:00:00.000Z');
      ruleRepo.countRulesByCountry.mockResolvedValue(new Map());
      countryDefaultRepo.findAll.mockResolvedValue([]);
      acknowledgmentRepo.findAll.mockResolvedValue([
        new SalesDocumentCountryAcknowledgment('ES', acknowledgedAt),
      ]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: 'ES',
          ruleCount: 0,
          invoiceDefaultConnectionId: null,
          receiptDefaultConnectionId: null,
          acknowledgedNoDocumentAt: acknowledgedAt.toISOString(),
        },
      ]);
    });

    it('should report the last-row mode of a country held on purpose, with no default connection (#4507)', async () => {
      ruleRepo.countRulesByCountry.mockResolvedValue(new Map([['CZ', 1]]));
      countryDefaultRepo.findAll.mockResolvedValue([
        new SalesDocumentCountryDefault('default-CZ', 'CZ', null, null, new Date(), new Date(), 'hold'),
      ]);
      acknowledgmentRepo.findAll.mockResolvedValue([]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: 'CZ',
          ruleCount: 1,
          invoiceDefaultConnectionId: null,
          receiptDefaultConnectionId: null,
          acknowledgedNoDocumentAt: null,
          lastRowMode: 'hold',
        },
      ]);
    });

    it('should include the "★ Rest of world" pseudo-country (`*`) like any other country', async () => {
      ruleRepo.countRulesByCountry.mockResolvedValue(new Map([['*', 1]]));
      countryDefaultRepo.findAll.mockResolvedValue([]);
      acknowledgmentRepo.findAll.mockResolvedValue([]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: '*',
          ruleCount: 1,
          invoiceDefaultConnectionId: null,
          receiptDefaultConnectionId: null,
          acknowledgedNoDocumentAt: null,
        },
      ]);
    });
  });

  describe('acknowledgment lifecycle (#2186)', () => {
    it('should persist a no-document acknowledgment', async () => {
      const acknowledgedAt = new Date('2026-02-01T00:00:00.000Z');
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);
      acknowledgmentRepo.upsert.mockResolvedValue(
        new SalesDocumentCountryAcknowledgment('IT', acknowledgedAt)
      );

      const result = await service.acknowledgeNoDocument('IT');

      expect(acknowledgmentRepo.upsert).toHaveBeenCalledWith('IT');
      expect(result).toEqual(new SalesDocumentCountryAcknowledgment('IT', acknowledgedAt));
    });

    it('should reject acknowledging a country that still has an active rule', async () => {
      ruleRepo.findByCountry.mockResolvedValue([existingRule()]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);

      await expect(service.acknowledgeNoDocument('PL')).rejects.toBeInstanceOf(
        SalesDocumentCountryAlreadyConfiguredException
      );
      expect(acknowledgmentRepo.upsert).not.toHaveBeenCalled();
    });

    it('should reject acknowledging a country that still has a country default', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([
        countryDefault({ country: 'DE', documentKind: 'invoice', connectionId: 'conn-invoice' }),
      ]);

      await expect(service.acknowledgeNoDocument('DE')).rejects.toBeInstanceOf(
        SalesDocumentCountryAlreadyConfiguredException
      );
      expect(acknowledgmentRepo.upsert).not.toHaveBeenCalled();
    });

    it('should explicitly clear an acknowledgment', async () => {
      await service.clearAcknowledgment('IT');
      expect(acknowledgmentRepo.delete).toHaveBeenCalledWith('IT');
    });

    it('should auto-clear the acknowledgment when a rule is created for that country', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([]);
      ruleRepo.create.mockResolvedValue(existingRule());

      await service.createRule(baseInput({ country: 'IT' }));

      expect(acknowledgmentRepo.delete).toHaveBeenCalledWith('IT');
    });

    it('should NOT clear the acknowledgment when rule creation is rejected by the conflict guard', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([existingRule()]);

      await expect(service.createRule(baseInput({ country: 'PL' }))).rejects.toBeInstanceOf(
        SalesDocumentRuleConflictException
      );

      expect(acknowledgmentRepo.delete).not.toHaveBeenCalled();
    });

    it('should auto-clear the acknowledgment when a country default is upserted for that country', async () => {
      countryDefaultRepo.upsert.mockResolvedValue(
        countryDefault({ country: 'NL', documentKind: 'invoice', connectionId: 'conn-nl' })
      );

      await service.upsertCountryDefault({
        country: 'NL',
        documentKind: 'invoice',
        connectionId: 'conn-nl',
      });

      expect(acknowledgmentRepo.delete).toHaveBeenCalledWith('NL');
    });
  });

  describe('country normalisation (#3176)', () => {
    it('should uppercase a mixed-case country before every rule lookup and write', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([]);
      ruleRepo.create.mockResolvedValue(existingRule());

      await service.createRule(baseInput({ country: 'pl' }));

      expect(ruleRepo.findByCountryAndConditionsHash).toHaveBeenCalledWith(
        'PL',
        expect.any(String)
      );
      expect(ruleRepo.create).toHaveBeenCalledWith(expect.objectContaining({ country: 'PL' }));
      expect(acknowledgmentRepo.delete).toHaveBeenCalledWith('PL');

      await service.listRules('pl');
      expect(ruleRepo.findByCountry).toHaveBeenCalledWith('PL');
    });

    it('should uppercase a mixed-case country before every country-default lookup and write', async () => {
      countryDefaultRepo.upsert.mockResolvedValue(
        countryDefault({ country: 'PL', documentKind: 'invoice', connectionId: 'conn-pl' })
      );

      await service.upsertCountryDefault({
        country: 'pl',
        documentKind: 'invoice',
        connectionId: 'conn-pl',
      });

      expect(countryDefaultRepo.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ country: 'PL' })
      );
      expect(acknowledgmentRepo.delete).toHaveBeenCalledWith('PL');

      await service.listCountryDefaults('pl');
      expect(countryDefaultRepo.findByCountry).toHaveBeenCalledWith('PL');
    });

    it('should trim + uppercase before acknowledging a country', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);
      countryDefaultRepo.findByCountry.mockResolvedValue([]);
      acknowledgmentRepo.upsert.mockResolvedValue(
        new SalesDocumentCountryAcknowledgment('PL', new Date())
      );

      await service.acknowledgeNoDocument(' pl ');

      expect(ruleRepo.findByCountry).toHaveBeenCalledWith('PL');
      expect(countryDefaultRepo.findByCountry).toHaveBeenCalledWith('PL');
      expect(acknowledgmentRepo.upsert).toHaveBeenCalledWith('PL');
    });

    it('should resolve routing for an order whose delivery-address country is lowercase against an uppercase rule scope', async () => {
      ruleRepo.findByCountry.mockImplementation((country) =>
        Promise.resolve(country === 'PL' ? [existingRule()] : [])
      );
      countryDefaultRepo.findByCountry.mockResolvedValue([]);
      thresholdRepo.findAll.mockResolvedValue([]);

      const decision = await service.resolveRouting({
        country: 'pl',
        totalGross: 100,
        currency: 'PLN',
        taxTreatment: undefined,
        buyerHasTaxId: false,
      });

      expect(ruleRepo.findByCountry).toHaveBeenCalledWith('PL');
      // A tier-1 RULE match carries `ruleId` (#3186); only a country default or
      // the Rest-of-world tier routes without one.
      expect(decision).toEqual({
        kind: 'route',
        documentKind: existingRule().documentKind,
        connectionId: existingRule().connectionId,
        ruleId: existingRule().id,
      });
    });

    it('should uppercase an orderCountry condition VALUE before hashing and persisting it', async () => {
      ruleRepo.findByCountryAndConditionsHash.mockResolvedValue([]);
      ruleRepo.create.mockResolvedValue(existingRule());

      await service.createRule(
        baseInput({ conditions: [{ field: 'orderCountry', op: 'eq', value: 'pl' }] })
      );

      // The evaluator compares `order.country === condition.value` and
      // `resolveRouting` always uppercases the order's country, so a stored
      // `pl` would never match again.
      expect(ruleRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          conditions: [{ field: 'orderCountry', op: 'eq', value: 'PL' }],
        })
      );

      // Ordering matters: the hash is a column of
      // `UQ_sales_document_rules_country_hash_from`, so it must be computed
      // over the NORMALISED conditions or `pl` and `PL` occupy two scopes.
      const expectedHash = computeSalesDocumentConditionsHash([
        { field: 'orderCountry', op: 'eq', value: 'PL' },
      ]);
      expect(ruleRepo.findByCountryAndConditionsHash).toHaveBeenCalledWith('PL', expectedHash);
      expect(ruleRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ conditionsHash: expectedHash })
      );
    });

    it('should fold a stray-case row the migration skipped into ONE market card', async () => {
      // The migration deliberately leaves a colliding stray-case row alone;
      // without a read-side fold it renders a second card for one country.
      ruleRepo.countRulesByCountry.mockResolvedValue(
        new Map([
          ['PL', 2],
          ['pl', 1],
        ])
      );
      countryDefaultRepo.findAll.mockResolvedValue([
        countryDefault({ country: 'pl', documentKind: 'invoice', connectionId: 'conn-infakt' }),
      ]);
      acknowledgmentRepo.findAll.mockResolvedValue([
        new SalesDocumentCountryAcknowledgment('Pl', new Date('2027-01-01T00:00:00.000Z')),
      ]);

      const summaries = await service.listConfiguredCountries();

      expect(summaries).toEqual([
        {
          country: 'PL',
          ruleCount: 3,
          invoiceDefaultConnectionId: 'conn-infakt',
          receiptDefaultConnectionId: null,
          lastRowMode: 'document',
          acknowledgedNoDocumentAt: '2027-01-01T00:00:00.000Z',
        },
      ]);
    });

    it('should resolve a batch keyed by the normalised country, even when two orders differ only in case', async () => {
      ruleRepo.findByCountries.mockResolvedValue([existingRule()]);
      countryDefaultRepo.findByCountries.mockResolvedValue([]);
      thresholdRepo.findAll.mockResolvedValue([]);

      const orderFacts = (country: string): SalesDocumentOrderFacts => ({
        country,
        totalGross: 100,
        currency: 'PLN',
        taxTreatment: undefined,
        buyerHasTaxId: false,
      });

      const [upper, lower] = await service.resolveRoutingBatch([
        orderFacts('PL'),
        orderFacts('pl'),
      ]);

      expect(ruleRepo.findByCountries).toHaveBeenCalledWith(['PL', '*']);
      expect(upper).toEqual(lower);
    });
  });
  describe('detectRuleOverlap (#3190)', () => {
    it('asks only about the draft country and reports the rival', async () => {
      ruleRepo.findByCountry.mockResolvedValue([existingRule()]);

      const verdict = await service.detectRuleOverlap({
        country: 'PL',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: false }],
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveTo: null,
      });

      // Country-scoped on purpose: two rules in different markets are already
      // disjoint by the engine's own tiering, so widening the read would spend
      // a scan to rediscover that.
      expect(ruleRepo.findByCountry).toHaveBeenCalledWith('PL');
      expect(verdict.overlapping).toEqual([
        {
          ruleId: existingRule().id,
          connectionId: existingRule().connectionId,
          documentKind: existingRule().documentKind,
        },
      ]);
    });

    // The repository matches `country` case-sensitively and `createRule`
    // uppercases what it writes, so an unnormalised country would read zero
    // rivals and answer an empty verdict - a FALSE "no conflict", which is the
    // one answer this check exists to make impossible. The browser always
    // sends a normalised country; the admin API can send anything.
    it('normalises the country and the condition values before comparing, as createRule does', async () => {
      ruleRepo.findByCountry.mockResolvedValue([]);

      await service.detectRuleOverlap({
        country: '  pl ',
        conditions: [{ field: 'orderCountry', op: 'eq', value: 'de' }],
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveTo: null,
      });

      expect(ruleRepo.findByCountry).toHaveBeenCalledWith('PL');
    });

    it('never writes - it is a read, and the engine still holds an ambiguous order', async () => {
      ruleRepo.findByCountry.mockResolvedValue([existingRule()]);

      await service.detectRuleOverlap({
        country: 'PL',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveTo: null,
      });

      expect(ruleRepo.create).not.toHaveBeenCalled();
    });
  });
});
