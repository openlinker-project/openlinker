/**
 * SalesDocumentQueueSummaryController - unit tests (#4552)
 *
 * Pins the read roles (the batch screen's) and that the controller hands the
 * service's summary through untouched.
 *
 * @module apps/api/src/sales-documents/http
 */
import type { ISalesDocumentBatchService } from '@openlinker/core/orders';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { SalesDocumentQueueSummaryController } from './sales-document-queue-summary.controller';

describe('SalesDocumentQueueSummaryController', () => {
  it('should be readable by admin, operator and viewer, like the batch screen', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, SalesDocumentQueueSummaryController.prototype.getQueueSummary)
    ).toEqual(['admin', 'operator', 'viewer']);
  });

  it('should return the service summary', async () => {
    const summary = { waiting: 4, byConnection: [{ connectionId: 'conn-a', waiting: 4 }] };
    const batches = { getQueueSummary: jest.fn().mockResolvedValue(summary) };
    const controller = new SalesDocumentQueueSummaryController(
      batches as unknown as ISalesDocumentBatchService
    );

    await expect(controller.getQueueSummary()).resolves.toEqual(summary);
  });
});
