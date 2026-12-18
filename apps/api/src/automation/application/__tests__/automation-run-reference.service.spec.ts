/**
 * Automation Run Reference Service Tests (#4416)
 */
import type { IOrderRecordService } from '@openlinker/core/orders';
import type { IReturnsService } from '@openlinker/core/returns';

import {
  AutomationRunReferenceService,
  runSubjectKey,
} from '../automation-run-reference.service';

describe('AutomationRunReferenceService', () => {
  let orders: jest.Mocked<Pick<IOrderRecordService, 'findByIds' | 'findInternalIdsByOrderNumber'>>;
  let returns: jest.Mocked<
    Pick<IReturnsService, 'getExternalReturnIds' | 'findReturnIdsByExternalReturnId'>
  >;
  let service: AutomationRunReferenceService;

  beforeEach(() => {
    orders = { findByIds: jest.fn().mockResolvedValue([]), findInternalIdsByOrderNumber: jest.fn() };
    returns = {
      getExternalReturnIds: jest.fn().mockResolvedValue(new Map()),
      findReturnIdsByExternalReturnId: jest.fn(),
    };
    service = new AutomationRunReferenceService(
      orders as unknown as IOrderRecordService,
      returns as unknown as IReturnsService,
    );
  });

  it('should resolve a page with one order read and one return read, deduplicated', async () => {
    orders.findByIds.mockResolvedValue([
      { internalOrderId: 'ol_order_1', orderNumber: '123456789' },
    ] as never);
    returns.getExternalReturnIds.mockResolvedValue(new Map([['ol_return_1', 'RET-5']]));

    const refs = await service.resolveReferences([
      { subjectKind: 'order', subjectId: 'ol_order_1' },
      { subjectKind: 'order', subjectId: 'ol_order_1' },
      { subjectKind: 'order', subjectId: 'ol_order_gone' },
      { subjectKind: 'return', subjectId: 'ol_return_1' },
    ]);

    expect(orders.findByIds).toHaveBeenCalledTimes(1);
    expect(orders.findByIds).toHaveBeenCalledWith(['ol_order_1', 'ol_order_gone']);
    expect(returns.getExternalReturnIds).toHaveBeenCalledTimes(1);
    expect(refs.get(runSubjectKey('order', 'ol_order_1'))).toBe('123456789');
    expect(refs.get(runSubjectKey('return', 'ol_return_1'))).toBe('RET-5');
    expect(refs.has(runSubjectKey('order', 'ol_order_gone'))).toBe(false);
  });

  it('should make no read for a kind that is not on the page', async () => {
    await service.resolveReferences([{ subjectKind: 'order', subjectId: 'ol_order_1' }]);
    expect(returns.getExternalReturnIds).not.toHaveBeenCalled();
  });

  it('should leave a return with no external number unreferenced', async () => {
    returns.getExternalReturnIds.mockResolvedValue(new Map([['ol_return_1', null]]));
    const refs = await service.resolveReferences([{ subjectKind: 'return', subjectId: 'ol_return_1' }]);
    expect(refs.size).toBe(0);
  });

  it('should find subject ids across orders and returns by exact number', async () => {
    orders.findInternalIdsByOrderNumber.mockResolvedValue(['ol_order_1']);
    returns.findReturnIdsByExternalReturnId.mockResolvedValue(['ol_return_9']);
    await expect(service.findSubjectIdsByReference('42')).resolves.toEqual([
      'ol_order_1',
      'ol_return_9',
    ]);
  });
});
