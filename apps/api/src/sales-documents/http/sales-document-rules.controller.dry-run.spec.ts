/**
 * SalesDocumentRulesController - dry-run route unit tests (#3191)
 *
 * @module apps/api/src/sales-documents/http
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  SalesDocumentInvalidConditionException,
} from '@openlinker/core/sales-documents';
import type {
  ISalesDocumentRulesService,
  SalesDocumentDecision,
  SalesDocumentRoutingTrace,
} from '@openlinker/core/sales-documents';

import { SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN } from '@openlinker/core/orders';
import { SalesDocumentRulesController } from './sales-document-rules.controller';
import { SalesDocumentCapabilityGuardService } from '../sales-document-capability-guard.service';
import type { DryRunSalesDocumentRuleDto } from './dto/dry-run-sales-document-rule.dto';

function traceOf(decision: SalesDocumentDecision): SalesDocumentRoutingTrace {
  return { decision, tier: 'held-none', restOfWorldSkipped: false, rules: [] };
}

describe('SalesDocumentRulesController - dry-run (#3191)', () => {
  let controller: SalesDocumentRulesController;
  let service: { dryRunRule: jest.Mock };
  let capabilityGuard: { assertConnectionSupportsKind: jest.Mock };

  function baseRequest(overrides: Partial<DryRunSalesDocumentRuleDto> = {}): DryRunSalesDocumentRuleDto {
    return {
      country: 'PL',
      conditions: [{ field: 'orderCountry', op: 'eq', stringValue: 'PL' }],
      documentKind: 'fiscal-receipt',
      connectionId: 'conn-1',
      sampleOrder: {
        country: 'PL',
        totalGross: 100,
        currency: 'PLN',
      },
      ...overrides,
    } as DryRunSalesDocumentRuleDto;
  }

  beforeEach(async () => {
    service = { dryRunRule: jest.fn() };
    capabilityGuard = { assertConnectionSupportsKind: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SalesDocumentRulesController],
      providers: [
        {
          provide: SALES_DOCUMENT_RULES_SERVICE_TOKEN,
          useValue: service as unknown as ISalesDocumentRulesService,
        },
        {
          provide: SalesDocumentCapabilityGuardService,
          useValue: capabilityGuard,
        },
        { provide: SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN, useValue: {} },
      ],
    }).compile();

    controller = module.get(SalesDocumentRulesController);
  });

  it('should never call the capability guard - a dry run persists nothing for it to protect', async () => {
    service.dryRunRule.mockResolvedValue(traceOf({ kind: 'unresolved', reason: 'no-configuration-for-country' }));

    await controller.dryRunRule(baseRequest());

    expect(capabilityGuard.assertConnectionSupportsKind).not.toHaveBeenCalled();
  });

  it('should project a matched decision, flagging the candidate rule via the sentinel id', async () => {
    service.dryRunRule.mockResolvedValue(traceOf({
      kind: 'route',
      documentKind: 'fiscal-receipt',
      connectionId: 'conn-1',
      ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
    }));

    const result = await controller.dryRunRule(baseRequest());

    expect(result).toEqual({
      kind: 'route',
      documentKind: 'fiscal-receipt',
      connectionId: 'conn-1',
      decidedBy: 'candidate',
      trace: {
        decision: expect.objectContaining({ kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'conn-1' }),
        tier: 'held-none',
        restOfWorldSkipped: false,
        rules: [],
      },
    });
  });

  it('should report a route matched by an ALREADY-SAVED rule distinctly from the candidate', async () => {
    service.dryRunRule.mockResolvedValue(traceOf({
      kind: 'route',
      documentKind: 'invoice',
      connectionId: 'conn-existing',
      ruleId: 'a-real-persisted-rule-id',
    }));

    const result = await controller.dryRunRule(baseRequest());

    expect(result.decidedBy).toBe('saved-rule');
  });

  it('should report a route decided by the tier-2 COUNTRY DEFAULT distinctly, never as a saved rule', async () => {
    // `ruleId` absent is what a country default looks like - the domain
    // type is explicit that its absence "must not imply [a rule] exists".
    service.dryRunRule.mockResolvedValue(traceOf({
      kind: 'route',
      documentKind: 'invoice',
      connectionId: 'conn-default',
    }));

    const result = await controller.dryRunRule(baseRequest());

    expect(result.decidedBy).toBe('country-default');
  });

  it('should project an unresolved decision with its reason', async () => {
    service.dryRunRule.mockResolvedValue(traceOf({ kind: 'unresolved', reason: 'net-priced-order' }));

    const result = await controller.dryRunRule(baseRequest());

    expect(result).toEqual({
      kind: 'unresolved',
      reason: 'net-priced-order',
      trace: {
        decision: { kind: 'unresolved', reason: 'net-priced-order' },
        tier: 'held-none',
        restOfWorldSkipped: false,
        rules: [],
      },
    });
  });

  it('should map an invalid-condition rejection to a 400', async () => {
    service.dryRunRule.mockRejectedValue(new SalesDocumentInvalidConditionException(0));

    await expect(controller.dryRunRule(baseRequest())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should pass the sample order through to the service untouched', async () => {
    service.dryRunRule.mockResolvedValue(traceOf({ kind: 'unresolved', reason: 'no-configuration-for-country' }));

    await controller.dryRunRule(
      baseRequest({
        sampleOrder: { country: 'DE', totalGross: 250.5, currency: 'EUR', buyerHasTaxId: true },
      }),
    );

    expect(service.dryRunRule).toHaveBeenCalledWith(
      expect.objectContaining({ country: 'PL', documentKind: 'fiscal-receipt', connectionId: 'conn-1' }),
      {
        country: 'DE',
        totalGross: 250.5,
        currency: 'EUR',
        taxTreatment: undefined,
        buyerHasTaxId: true,
        sourceConnectionId: null,
        paymentMethod: undefined,
        buyerWantsInvoice: undefined,
      },
    );
  });

  it('should pass the #4437 facts through and return the trace', async () => {
    service.dryRunRule.mockResolvedValue({
      decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-1', ruleId: 'r-1' },
      tier: 'rule',
      restOfWorldSkipped: true,
      rules: [
        {
          ruleId: 'r-1',
          scope: 'country',
          inForce: true,
          matched: true,
          conditions: [{ index: 0, field: 'sourceConnection', result: 'yes' }],
        },
      ],
    } satisfies SalesDocumentRoutingTrace);

    const result = await controller.dryRunRule(
      baseRequest({
        conditions: [{ field: 'sourceConnection', op: 'in', values: ['conn-allegro'] }],
        sampleOrder: {
          country: 'PL',
          totalGross: 100,
          currency: 'PLN',
          sourceConnectionId: 'conn-allegro',
          paymentMethod: 'cash_on_delivery',
          buyerWantsInvoice: true,
        },
      }),
    );

    expect(service.dryRunRule).toHaveBeenCalledWith(
      expect.objectContaining({
        conditions: [{ field: 'sourceConnection', op: 'in', values: ['conn-allegro'] }],
      }),
      expect.objectContaining({
        sourceConnectionId: 'conn-allegro',
        paymentMethod: 'cash_on_delivery',
        buyerWantsInvoice: true,
      }),
    );
    expect(result.trace).toEqual({
      decision: { kind: 'route', documentKind: 'invoice', connectionId: 'conn-1', ruleId: 'r-1' },
      tier: 'rule',
      restOfWorldSkipped: true,
      rules: [
        {
          ruleId: 'r-1',
          scope: 'country',
          inForce: true,
          matched: true,
          conditions: [{ index: 0, field: 'sourceConnection', result: 'yes' }],
        },
      ],
    });
  });
});
