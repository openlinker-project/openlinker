/**
 * SalesDocumentRulesReevaluateHandler tests (#4488)
 */
import type { ISalesDocumentRuleReevaluationService } from '@openlinker/core/orders';
import type { SyncJob } from '@openlinker/core/sync';
import { SalesDocumentRulesReevaluateHandler } from './sales-document-rules-reevaluate.handler';

describe('SalesDocumentRulesReevaluateHandler', () => {
  let reevaluation: { reevaluateRule: jest.Mock };
  let handler: SalesDocumentRulesReevaluateHandler;

  beforeEach(() => {
    reevaluation = {
      reevaluateRule: jest.fn().mockResolvedValue({ examined: 3, matched: 1, indeterminate: 0 }),
    };
    handler = new SalesDocumentRulesReevaluateHandler(
      reevaluation as unknown as ISalesDocumentRuleReevaluationService,
    );
  });

  it('should re-evaluate the rule the payload names', async () => {
    const result = await handler.execute({
      id: 'job-1',
      payload: { schemaVersion: 1, ruleId: 'rule-1' },
    } as unknown as SyncJob);

    expect(reevaluation.reevaluateRule).toHaveBeenCalledWith('rule-1');
    expect(result).toEqual({ outcome: 'ok' });
  });

  it('should report a terminal business failure for an unreadable payload', async () => {
    const result = await handler.execute({ id: 'job-1', payload: {} } as unknown as SyncJob);

    expect(reevaluation.reevaluateRule).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: 'business_failure' });
  });

  it('should let a read failure throw so the runner retries', async () => {
    reevaluation.reevaluateRule.mockRejectedValue(new Error('db down'));

    await expect(
      handler.execute({ id: 'job-1', payload: { ruleId: 'rule-1' } } as unknown as SyncJob),
    ).rejects.toThrow('db down');
  });
});
