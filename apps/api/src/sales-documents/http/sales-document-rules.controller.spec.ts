/**
 * Sales-Document Rules Controller - unit tests (#3299)
 *
 * The controller's own siblings (`SalesDocumentMarketsController`,
 * `SalesDocumentTemplatesController`) already have specs; this one had none.
 * Constructed directly (the `SalesDocumentTemplatesController` shape) rather
 * than through a `TestingModule`, since the constructor takes two plain
 * dependencies and no framework wiring is under test.
 *
 * @module apps/api/src/sales-documents/http
 */
import type { UpdateSalesDocumentRuleDto } from './dto/update-sales-document-rule.dto';
import type { CreateSalesDocumentRuleDto } from './dto/create-sales-document-rule.dto';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { ISalesDocumentRulesService } from '@openlinker/core/sales-documents';
import {
  SalesDocumentCountryAlreadyConfiguredException,
  SalesDocumentCountryDefaultNotFoundException,
  SalesDocumentInvalidConditionException,
  SalesDocumentInvalidCountryDefaultException,
  SalesDocumentRuleConflictException,
  SalesDocumentRuleNotFoundException,
  SalesDocumentRuleOverlapException,
  SalesDocumentThresholdNotFoundException,
} from '@openlinker/core/sales-documents';
import type { ISalesDocumentRuleReevaluationService } from '@openlinker/core/orders';
import { SalesDocumentRulesController } from './sales-document-rules.controller';
import type { PreviewSalesDocumentRuleSetDto } from './dto/preview-sales-document-rule-set.dto';
import type { SalesDocumentCapabilityGuardService } from '../sales-document-capability-guard.service';

describe('SalesDocumentRulesController', () => {
  let service: jest.Mocked<ISalesDocumentRulesService>;
  let capabilityGuard: jest.Mocked<
    Pick<
      SalesDocumentCapabilityGuardService,
      'assertConnectionSupportsKind' | 'assertSourceConnectionsExist' | 'assertSameSalesSpace'
    >
  >;
  let controller: SalesDocumentRulesController;
  let reevaluation: jest.Mocked<
    Pick<
      ISalesDocumentRuleReevaluationService,
      | 'previewRule'
      | 'previewRuleSet'
      | 'requestRuleReevaluation'
      | 'requestDeletedRuleReevaluation'
      | 'requestCountryDefaultReevaluation'
    >
  >;

  const ruleFixture = {
    id: 'rule-1',
    country: 'PL',
    conditions: [{ field: 'buyerHasTaxId' as const, op: 'eq' as const, value: true }],
    conditionsHash: 'hash-1',
    documentKind: 'invoice',
    connectionId: 'conn-1',
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
    provenance: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    status: 'active' as const,
  };

  beforeEach(() => {
    service = {
      listRules: jest.fn(),
      createRule: jest.fn(),
      detectRuleOverlap: jest.fn(),
      deleteRule: jest.fn(),
      listCountryDefaults: jest.fn(),
      upsertCountryDefault: jest.fn(),
      deleteCountryDefault: jest.fn(),
      listThresholds: jest.fn(),
      listConfiguredCountries: jest.fn(),
      acknowledgeNoDocument: jest.fn(),
      clearAcknowledgment: jest.fn(),
      getRule: jest.fn().mockResolvedValue({ ...ruleFixture, status: 'draft' }),
      updateRule: jest.fn(),
      enableRule: jest.fn(),
      disableRule: jest.fn(),
      findOverlapsWith: jest.fn().mockResolvedValue(new Map()),
    } as unknown as jest.Mocked<ISalesDocumentRulesService>;
    reevaluation = {
      previewRule: jest.fn(),
      previewRuleSet: jest.fn(),
      requestRuleReevaluation: jest.fn().mockResolvedValue(undefined),
      requestDeletedRuleReevaluation: jest.fn().mockResolvedValue(undefined),
      requestCountryDefaultReevaluation: jest.fn().mockResolvedValue(undefined),
    };
    capabilityGuard = {
      assertConnectionSupportsKind: jest.fn().mockResolvedValue(undefined),
      assertSourceConnectionsExist: jest.fn().mockResolvedValue(undefined),
      assertSameSalesSpace: jest.fn().mockResolvedValue(undefined),
    };
    controller = new SalesDocumentRulesController(
      service,
      capabilityGuard as unknown as SalesDocumentCapabilityGuardService,
      reevaluation as unknown as ISalesDocumentRuleReevaluationService
    );
  });

  describe('rule lifecycle (#4488)', () => {
    it('should refuse a PATCH whose sourceConnection condition names an unknown channel', async () => {
      capabilityGuard.assertSourceConnectionsExist.mockRejectedValue(new Error('unknown channel'));

      await expect(
        controller.updateRule('rule-1', {
          conditions: [{ field: 'sourceConnection', op: 'in', values: ['nope'] }],
        } as unknown as UpdateSalesDocumentRuleDto)
      ).rejects.toThrow('unknown channel');
      expect(service.updateRule).not.toHaveBeenCalled();
    });

    it('should list each rule with the active rules it collides with', async () => {
      service.listRules.mockResolvedValue([ruleFixture]);
      service.findOverlapsWith.mockResolvedValue(new Map([['rule-1', ['rule-2']]]));

      const [dto] = await controller.listRules('PL');

      expect(dto).toMatchObject({ status: 'active', overlapsWith: ['rule-2'] });
    });

    it('should enable a draft and enqueue the re-evaluation of waiting orders', async () => {
      service.enableRule.mockResolvedValue(ruleFixture);

      const dto = await controller.enableRule('rule-1');

      expect(dto.status).toBe('active');
      expect(reevaluation.requestRuleReevaluation).toHaveBeenCalledWith(ruleFixture, { wasActive: false });
    });

    it('should check the draft connection can still issue its kind before enabling', async () => {
      service.enableRule.mockResolvedValue(ruleFixture);

      await controller.enableRule('rule-1');

      expect(capabilityGuard.assertConnectionSupportsKind).toHaveBeenCalledWith('conn-1', 'invoice');
    });

    it('should not enable a draft whose connection lost the capability', async () => {
      capabilityGuard.assertConnectionSupportsKind.mockRejectedValue(new BadRequestException('no capability'));

      await expect(controller.enableRule('rule-1')).rejects.toBeInstanceOf(BadRequestException);
      expect(service.enableRule).not.toHaveBeenCalled();
    });

    it('should re-check the capability when a PATCH keeps the rule active', async () => {
      service.getRule.mockResolvedValue(ruleFixture);
      service.updateRule.mockResolvedValue(ruleFixture);

      await controller.updateRule('rule-1', {
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', boolValue: true }],
      } as unknown as UpdateSalesDocumentRuleDto);

      expect(capabilityGuard.assertConnectionSupportsKind).toHaveBeenCalledWith('conn-1', 'invoice');
    });

    it('should answer 409 with overlapsWith while enabling would collide', async () => {
      service.enableRule.mockRejectedValue(
        new SalesDocumentRuleOverlapException('rule-1', ['rule-2', 'rule-3'])
      );

      const error = await controller.enableRule('rule-1').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'SALES_DOCUMENT_RULE_OVERLAP',
        overlapsWith: ['rule-2', 'rule-3'],
        params: { ruleId: 'rule-1', overlapCount: 2 },
      });
      expect(reevaluation.requestRuleReevaluation).not.toHaveBeenCalled();
    });

    it('should disable a rule back to draft and re-decide its country', async () => {
      const draft = { ...ruleFixture, status: 'draft' as const };
      service.getRule.mockResolvedValue(ruleFixture);
      service.disableRule.mockResolvedValue(draft);

      await expect(controller.disableRule('rule-1')).resolves.toMatchObject({ status: 'draft' });
      expect(reevaluation.requestRuleReevaluation).toHaveBeenCalledWith(draft, { wasActive: true });
    });

    it('should tell the re-evaluation a PATCH to draft stopped an active rule routing', async () => {
      const draft = { ...ruleFixture, status: 'draft' as const };
      service.getRule.mockResolvedValue(ruleFixture);
      service.updateRule.mockResolvedValue(draft);

      await controller.updateRule('rule-1', { status: 'draft' });

      expect(reevaluation.requestRuleReevaluation).toHaveBeenCalledWith(draft, { wasActive: true });
    });

    it('should answer 409 with overlapsWith when an active create collides, without a ruleId', async () => {
      service.createRule.mockRejectedValue(new SalesDocumentRuleOverlapException(null, ['rule-2']));

      const error = await controller
        .createRule({
          country: 'PL',
          conditions: [],
          documentKind: 'invoice',
          connectionId: 'conn-1',
          effectiveFrom: '2026-01-01',
        } as unknown as CreateSalesDocumentRuleDto)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'SALES_DOCUMENT_RULE_OVERLAP',
        overlapsWith: ['rule-2'],
        params: { overlapCount: 1 },
      });
    });

    it('should 404 an edit of an unknown rule', async () => {
      service.updateRule.mockRejectedValue(new SalesDocumentRuleNotFoundException('nope'));

      await expect(controller.updateRule('nope', { status: 'draft' })).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('should check the capability of a changed connection, then edit', async () => {
      service.getRule.mockResolvedValue(ruleFixture);
      service.updateRule.mockResolvedValue({ ...ruleFixture, connectionId: 'conn-2' });

      await controller.updateRule('rule-1', { connectionId: 'conn-2', effectiveTo: null });

      expect(capabilityGuard.assertConnectionSupportsKind).toHaveBeenCalledWith(
        'conn-2',
        'invoice'
      );
      expect(service.updateRule).toHaveBeenCalledWith(
        'rule-1',
        expect.objectContaining({
          connectionId: 'conn-2',
          effectiveTo: null,
          conditions: undefined,
        })
      );
    });

    it('should keep the saved rule when the re-evaluation cannot be enqueued', async () => {
      service.enableRule.mockResolvedValue(ruleFixture);
      reevaluation.requestRuleReevaluation.mockRejectedValue(new Error('queue down'));

      await expect(controller.enableRule('rule-1')).resolves.toMatchObject({ id: 'rule-1' });
    });

    it('should preview how many waiting orders a draft would route', async () => {
      reevaluation.previewRule.mockResolvedValue({ count: 51, capped: false, sample: ['o1'] });

      const dto = await controller.previewRule({
        country: 'PL',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', boolValue: true }],
        documentKind: 'invoice',
        connectionId: 'conn-1',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
      });

      expect(dto).toEqual({ count: 51, capped: false, sample: ['o1'] });
      expect(reevaluation.previewRule).toHaveBeenCalledWith(
        expect.objectContaining({
          country: 'PL',
          effectiveFrom: new Date('2026-01-01'),
          effectiveTo: null,
          conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        })
      );
    });
  });

  describe('listRules', () => {
    it('should delegate to the service and map each rule to a response DTO', async () => {
      service.listRules.mockResolvedValue([ruleFixture]);

      const result = await controller.listRules('PL');

      expect(service.listRules).toHaveBeenCalledWith('PL');
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ id: 'rule-1', country: 'PL', documentKind: 'invoice' });
    });

    it('should answer 400 instead of throwing a TypeError when country is missing', async () => {
      await expect(controller.listRules(undefined)).rejects.toBeInstanceOf(BadRequestException);
      expect(service.listRules).not.toHaveBeenCalled();
    });

    it('should reject an empty country before calling the service', async () => {
      await expect(controller.listRules('')).rejects.toBeInstanceOf(BadRequestException);
      expect(service.listRules).not.toHaveBeenCalled();
    });

    it('should reject a country longer than 8 characters before calling the service', async () => {
      await expect(controller.listRules('123456789')).rejects.toBeInstanceOf(BadRequestException);
      expect(service.listRules).not.toHaveBeenCalled();
    });

    it("should accept the '*' Rest-of-world sentinel", async () => {
      service.listRules.mockResolvedValue([]);

      await controller.listRules('*');

      expect(service.listRules).toHaveBeenCalledWith('*');
    });
  });

  describe('createRule', () => {
    const dto = {
      country: 'PL',
      conditions: [{ field: 'buyerHasTaxId' as const, op: 'eq' as const, boolValue: true }],
      documentKind: 'invoice' as const,
      connectionId: 'conn-1',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      provenance: null,
    };

    it('should check the connection capability before creating the rule', async () => {
      service.createRule.mockResolvedValue(ruleFixture);

      await controller.createRule(dto);

      expect(capabilityGuard.assertConnectionSupportsKind).toHaveBeenCalledWith(
        'conn-1',
        'invoice'
      );
      expect(service.createRule).toHaveBeenCalledWith(
        expect.objectContaining({
          country: 'PL',
          documentKind: 'invoice',
          connectionId: 'conn-1',
          conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        })
      );
    });

    it('should refuse a rule whose sourceConnection condition names an unknown connection before creating it', async () => {
      capabilityGuard.assertSourceConnectionsExist.mockRejectedValue(
        new BadRequestException('unknown')
      );

      await expect(
        controller.createRule({
          ...dto,
          conditions: [{ field: 'sourceConnection', op: 'in', values: ['ghost'] }],
        })
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(capabilityGuard.assertSourceConnectionsExist).toHaveBeenCalledWith([
        { field: 'sourceConnection', op: 'in', values: ['ghost'] },
      ]);
      expect(service.createRule).not.toHaveBeenCalled();
    });

    it('should map a conflict from the service to 409', async () => {
      service.createRule.mockRejectedValue(
        new SalesDocumentRuleConflictException('rule-2', 'conn-2')
      );

      await expect(controller.createRule(dto)).rejects.toBeInstanceOf(ConflictException);
    });

    it('should map an invalid-condition error from the service to 400', async () => {
      service.createRule.mockRejectedValue(new SalesDocumentInvalidConditionException(0));

      await expect(controller.createRule(dto)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should let an unrecognized error propagate unchanged', async () => {
      const unknown = new Error('boom');
      service.createRule.mockRejectedValue(unknown);

      await expect(controller.createRule(dto)).rejects.toBe(unknown);
    });
  });

  describe('checkRuleOverlap', () => {
    const overlapDto = {
      country: 'PL',
      conditions: [{ field: 'buyerHasTaxId' as const, op: 'eq' as const, boolValue: true }],
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      excludeRuleId: 'rule-being-edited',
    };
    const emptyVerdict = { overlapping: [], disjoint: [], undecided: [] };

    it('should validate the country param before calling the service', async () => {
      await expect(
        controller.checkRuleOverlap({ ...overlapDto, country: '' })
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(service.detectRuleOverlap).not.toHaveBeenCalled();
    });

    it('should reject a country longer than 8 characters', async () => {
      await expect(
        controller.checkRuleOverlap({ ...overlapDto, country: '123456789' })
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(service.detectRuleOverlap).not.toHaveBeenCalled();
    });

    it('should delegate to detectRuleOverlap with the mapped domain conditions and excludeRuleId', async () => {
      service.detectRuleOverlap.mockResolvedValue(emptyVerdict);

      await controller.checkRuleOverlap(overlapDto);

      expect(service.detectRuleOverlap).toHaveBeenCalledWith({
        country: 'PL',
        conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
        effectiveFrom: new Date('2026-01-01'),
        effectiveTo: null,
        excludeRuleId: 'rule-being-edited',
      });
    });

    it('should never check the connection capability - it is a read', async () => {
      service.detectRuleOverlap.mockResolvedValue(emptyVerdict);

      await controller.checkRuleOverlap(overlapDto);

      expect(capabilityGuard.assertConnectionSupportsKind).not.toHaveBeenCalled();
    });

    it('should map the verdict into the response shape verbatim', async () => {
      service.detectRuleOverlap.mockResolvedValue({
        overlapping: [{ ruleId: 'rule-2', connectionId: 'conn-2', documentKind: 'invoice' }],
        disjoint: [{ ruleId: 'rule-3', reason: 'currency' }],
        undecided: [{ ruleId: 'rule-4', reason: 'unreadable-condition' }],
      });

      const result = await controller.checkRuleOverlap(overlapDto);

      expect(result.overlapping).toEqual([
        { ruleId: 'rule-2', connectionId: 'conn-2', documentKind: 'invoice' },
      ]);
      expect(result.disjoint).toEqual([{ ruleId: 'rule-3', reason: 'currency' }]);
      expect(result.undecided).toEqual([{ ruleId: 'rule-4', reason: 'unreadable-condition' }]);
    });

    it('should reject a malformed condition (DTO-level toDomain gate) rather than sending it to the service', async () => {
      // `buyerHasTaxId` requires a boolean `boolValue` - the DTO's own
      // `toDomain` throws before the service is ever called, exactly as it
      // does on the `createRule` path (`sales-document-condition.dto.ts`).
      const malformed = {
        ...overlapDto,
        conditions: [{ field: 'buyerHasTaxId' as const, op: 'eq' as const }],
      };

      await expect(controller.checkRuleOverlap(malformed)).rejects.toBeInstanceOf(
        BadRequestException
      );
      expect(service.detectRuleOverlap).not.toHaveBeenCalled();
    });

    it('should reject a blank-after-trim orderCountry condition value', async () => {
      const malformed = {
        ...overlapDto,
        conditions: [{ field: 'orderCountry' as const, op: 'eq' as const, stringValue: '   ' }],
      };

      await expect(controller.checkRuleOverlap(malformed)).rejects.toBeInstanceOf(
        BadRequestException
      );
      expect(service.detectRuleOverlap).not.toHaveBeenCalled();
    });

    it('should reject an orderTotalGross condition with a non-decimal-string amount', async () => {
      const malformed = {
        ...overlapDto,
        conditions: [
          {
            field: 'orderTotalGross' as const,
            op: 'gte' as const,
            amount: 'not-a-number',
            currency: 'PLN',
          },
        ],
      };

      await expect(controller.checkRuleOverlap(malformed)).rejects.toBeInstanceOf(
        BadRequestException
      );
      expect(service.detectRuleOverlap).not.toHaveBeenCalled();
    });

    it('should reject an orderTotalGross condition whose op is neither gte nor lt', async () => {
      const malformed = {
        ...overlapDto,
        conditions: [
          {
            field: 'orderTotalGross' as const,
            op: 'eq' as const,
            amount: '450.00',
            currency: 'PLN',
          },
        ],
      };

      await expect(controller.checkRuleOverlap(malformed)).rejects.toBeInstanceOf(
        BadRequestException
      );
      expect(service.detectRuleOverlap).not.toHaveBeenCalled();
    });

    it('should treat effectiveTo as null when omitted', async () => {
      service.detectRuleOverlap.mockResolvedValue(emptyVerdict);

      await controller.checkRuleOverlap({ ...overlapDto, effectiveTo: undefined });

      expect(service.detectRuleOverlap).toHaveBeenCalledWith(
        expect.objectContaining({ effectiveTo: null })
      );
    });
  });

  describe('deleteRule', () => {
    it('should delete, then re-decide what the deleted rule routed', async () => {
      service.deleteRule.mockResolvedValue(ruleFixture);

      await controller.deleteRule('rule-1');

      expect(service.deleteRule).toHaveBeenCalledWith('rule-1');
      expect(reevaluation.requestDeletedRuleReevaluation).toHaveBeenCalledWith(ruleFixture);
    });

    it('should keep the delete when the re-evaluation cannot be enqueued', async () => {
      service.deleteRule.mockResolvedValue(ruleFixture);
      reevaluation.requestDeletedRuleReevaluation.mockRejectedValue(new Error('queue down'));

      await expect(controller.deleteRule('rule-1')).resolves.toBeUndefined();
    });

    it('should map a not-found error to 404', async () => {
      service.deleteRule.mockRejectedValue(new SalesDocumentRuleNotFoundException('rule-1'));

      await expect(controller.deleteRule('rule-1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listCountryDefaults', () => {
    it('should validate the country param before calling the service', async () => {
      await expect(controller.listCountryDefaults('')).rejects.toBeInstanceOf(BadRequestException);
      expect(service.listCountryDefaults).not.toHaveBeenCalled();
    });

    it('should delegate to the service and map each default', async () => {
      const countryDefaultFixture = {
        id: 'def-1',
        country: 'PL',
        documentKind: 'invoice' as const,
        connectionId: 'conn-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        mode: 'document' as const,
      };
      service.listCountryDefaults.mockResolvedValue([countryDefaultFixture]);

      const result = await controller.listCountryDefaults('PL');

      expect(service.listCountryDefaults).toHaveBeenCalledWith('PL');
      expect(result).toEqual([
        { id: 'def-1', country: 'PL', mode: 'document', documentKind: 'invoice', connectionId: 'conn-1' },
      ]);
    });
  });

  describe('upsertCountryDefault', () => {
    const dto = { country: 'PL', documentKind: 'invoice' as const, connectionId: 'conn-1' };

    it('should check the connection capability before upserting', async () => {
      service.upsertCountryDefault.mockResolvedValue({
        id: 'def-1',
        country: 'PL',
        documentKind: 'invoice',
        connectionId: 'conn-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        mode: 'document',
      });

      await controller.upsertCountryDefault(dto);

      expect(capabilityGuard.assertConnectionSupportsKind).toHaveBeenCalledWith(
        'conn-1',
        'invoice'
      );
      expect(service.upsertCountryDefault).toHaveBeenCalledWith({ ...dto, mode: 'document' });
      expect(reevaluation.requestCountryDefaultReevaluation).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'def-1' }),
        'set',
      );
    });

    // #4507
    it('should set a hold last row without a capability check and re-decide the country', async () => {
      const holdRow = {
        id: 'def-2',
        country: 'PL',
        documentKind: null,
        connectionId: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        mode: 'hold' as const,
      };
      service.upsertCountryDefault.mockResolvedValue(holdRow);

      const result = await controller.upsertCountryDefault({ country: 'PL', mode: 'hold' });

      expect(capabilityGuard.assertConnectionSupportsKind).not.toHaveBeenCalled();
      expect(service.upsertCountryDefault).toHaveBeenCalledWith({
        country: 'PL',
        mode: 'hold',
        documentKind: null,
        connectionId: null,
      });
      expect(result).toEqual({ id: 'def-2', country: 'PL', mode: 'hold', documentKind: null, connectionId: null });
      expect(reevaluation.requestCountryDefaultReevaluation).toHaveBeenCalledWith(holdRow, 'set');
    });

    it('should answer 400 VALIDATION_FAILED naming the field when the last row does not hold together', async () => {
      service.upsertCountryDefault.mockRejectedValue(
        new SalesDocumentInvalidCountryDefaultException('connectionId', 'required-for-document')
      );

      const error = await controller
        .upsertCountryDefault({ country: 'PL', mode: 'document', documentKind: 'invoice' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        fields: [{ path: 'connectionId', code: 'required-for-document' }],
      });
      expect(capabilityGuard.assertConnectionSupportsKind).not.toHaveBeenCalled();
      expect(reevaluation.requestCountryDefaultReevaluation).not.toHaveBeenCalled();
    });
  });

  describe('previewRuleSet (#4507)', () => {
    const preview = {
      total: 16,
      capped: false,
      outcomes: [
        { outcome: 'document' as const, documentKind: 'fiscal-receipt', reason: null, count: 13, sample: ['o1'] },
        { outcome: 'document' as const, documentKind: 'invoice', reason: null, count: 3, sample: ['o2'] },
      ],
    };

    it('should hand the candidate set to the preview and answer its counts', async () => {
      reevaluation.previewRuleSet.mockResolvedValue(preview);

      const result = await controller.previewRuleSet({
        country: 'PL',
        rules: [
          {
            conditions: [{ field: 'buyerHasTaxId', op: 'eq', boolValue: true }],
            documentKind: 'invoice',
            connectionId: 'conn-1',
          },
        ],
        lastRow: { mode: 'document', documentKind: 'fiscal-receipt', connectionId: 'conn-2' },
      } as unknown as PreviewSalesDocumentRuleSetDto);

      expect(reevaluation.previewRuleSet).toHaveBeenCalledWith({
        country: 'PL',
        rules: [
          {
            conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
            documentKind: 'invoice',
            connectionId: 'conn-1',
          },
        ],
        lastRow: { mode: 'document', documentKind: 'fiscal-receipt', connectionId: 'conn-2' },
      });
      expect(result).toEqual(preview);
      expect(service.createRule).not.toHaveBeenCalled();
      expect(service.upsertCountryDefault).not.toHaveBeenCalled();
    });

    it('should refuse a candidate last row that does not hold together before evaluating anything', async () => {
      const error = await controller
        .previewRuleSet({
          country: 'PL',
          rules: [],
          lastRow: { mode: 'hold', connectionId: 'conn-1' },
        } as unknown as PreviewSalesDocumentRuleSetDto)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        fields: [{ path: 'connectionId', code: 'not-allowed-for-mode' }],
      });
      expect(reevaluation.previewRuleSet).not.toHaveBeenCalled();
    });

    it('should keep the stored last row when none is given', async () => {
      reevaluation.previewRuleSet.mockResolvedValue(preview);

      await controller.previewRuleSet({ country: 'PL', rules: [] } as unknown as PreviewSalesDocumentRuleSetDto);

      expect(reevaluation.previewRuleSet).toHaveBeenCalledWith({ country: 'PL', rules: [], lastRow: null });
    });
  });

  describe('deleteCountryDefault', () => {
    it('should delete, then re-decide the default country', async () => {
      const deleted = {
        id: 'def-1',
        country: '*',
        documentKind: 'invoice',
        connectionId: 'conn-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        mode: 'document' as const,
      };
      service.deleteCountryDefault.mockResolvedValue(deleted);

      await controller.deleteCountryDefault('def-1');

      expect(service.deleteCountryDefault).toHaveBeenCalledWith('def-1');
      expect(reevaluation.requestCountryDefaultReevaluation).toHaveBeenCalledWith(deleted, 'deleted');
    });

    it('should map a not-found error to 404', async () => {
      service.deleteCountryDefault.mockRejectedValue(
        new SalesDocumentCountryDefaultNotFoundException('def-1')
      );

      await expect(controller.deleteCountryDefault('def-1')).rejects.toBeInstanceOf(
        NotFoundException
      );
    });
  });

  describe('listThresholds', () => {
    it('should delegate to the service with no arguments', async () => {
      service.listThresholds.mockResolvedValue([
        {
          ref: 'pl-vat-invoice-threshold',
          amount: 450,
          currency: 'PLN',
          comparisonOp: 'gte' as const,
          versionEffectiveFrom: new Date('2026-01-01'),
          versionEffectiveTo: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      ]);

      const result = await controller.listThresholds();

      expect(service.listThresholds).toHaveBeenCalledWith();
      expect(result[0]).toMatchObject({
        ref: 'pl-vat-invoice-threshold',
        amount: 450,
        currency: 'PLN',
      });
    });
  });

  describe('listConfiguredCountries', () => {
    it('should delegate to the service and map each summary', async () => {
      service.listConfiguredCountries.mockResolvedValue([
        {
          country: 'PL',
          ruleCount: 2,
          invoiceDefaultConnectionId: 'conn-1',
          receiptDefaultConnectionId: null,
          acknowledgedNoDocumentAt: null,
        },
      ]);

      const result = await controller.listConfiguredCountries();

      expect(result[0]).toMatchObject({ country: 'PL', ruleCount: 2 });
    });
  });

  describe('acknowledgeNoDocument', () => {
    it('should validate the country param before calling the service', async () => {
      await expect(controller.acknowledgeNoDocument('')).rejects.toBeInstanceOf(
        BadRequestException
      );
      expect(service.acknowledgeNoDocument).not.toHaveBeenCalled();
    });

    it('should delegate to the service', async () => {
      service.acknowledgeNoDocument.mockResolvedValue({
        country: 'PL',
        acknowledgedAt: new Date('2026-01-01T00:00:00.000Z'),
      });

      const result = await controller.acknowledgeNoDocument('PL');

      expect(service.acknowledgeNoDocument).toHaveBeenCalledWith('PL');
      expect(result.country).toBe('PL');
    });

    it('should map an already-configured error to 409', async () => {
      service.acknowledgeNoDocument.mockRejectedValue(
        new SalesDocumentCountryAlreadyConfiguredException('PL')
      );

      await expect(controller.acknowledgeNoDocument('PL')).rejects.toBeInstanceOf(
        ConflictException
      );
    });
  });

  describe('clearAcknowledgment', () => {
    it('should validate the country param before calling the service', async () => {
      await expect(controller.clearAcknowledgment('')).rejects.toBeInstanceOf(BadRequestException);
      expect(service.clearAcknowledgment).not.toHaveBeenCalled();
    });

    it('should delegate to the service', async () => {
      await controller.clearAcknowledgment('PL');

      expect(service.clearAcknowledgment).toHaveBeenCalledWith('PL');
    });
  });

  describe('toHttpException fallback (via deleteRule)', () => {
    it('should map a threshold-not-found error to 400', async () => {
      service.deleteRule.mockRejectedValue(new SalesDocumentThresholdNotFoundException('some-ref'));

      await expect(controller.deleteRule('rule-1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('route roles', () => {
    const roles = (method: keyof SalesDocumentRulesController): unknown =>
      Reflect.getMetadata(ROLES_KEY, SalesDocumentRulesController.prototype[method]) ??
      Reflect.getMetadata(ROLES_KEY, SalesDocumentRulesController);

    it.each([
      'listRules',
      'previewRule',
      'checkRuleOverlap',
      'dryRunRule',
      'listCountryDefaults',
      'listThresholds',
      'listConfiguredCountries',
    ] as const)('should open the read %s to admin, operator and viewer', (method) => {
      expect(roles(method)).toEqual(['admin', 'operator', 'viewer']);
    });

    it.each([
      'createRule',
      'updateRule',
      'enableRule',
      'disableRule',
      'deleteRule',
      'upsertCountryDefault',
      'deleteCountryDefault',
      'previewRuleSet',
      'acknowledgeNoDocument',
      'clearAcknowledgment',
    ] as const)('should keep the write %s admin-only', (method) => {
      expect(roles(method)).toEqual(['admin']);
    });
  });
});
