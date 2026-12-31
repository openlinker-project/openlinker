/**
 * Order Shipping Notice Service - unit tests (#4384)
 *
 * @module libs/core/src/orders/application/services/__tests__
 */
import type { OrderRecordRepositoryPort } from '../../../domain/ports/order-record-repository.port';
import { OrderShippingNoticeService } from '../order-shipping-notice.service';

describe('OrderShippingNoticeService', () => {
  let repository: { recordShippingNotice: jest.Mock; recordParcelLink: jest.Mock };
  let service: OrderShippingNoticeService;

  beforeEach(() => {
    repository = {
      recordShippingNotice: jest.fn().mockResolvedValue(undefined),
      recordParcelLink: jest.fn().mockResolvedValue(undefined),
    };
    service = new OrderShippingNoticeService(repository as unknown as OrderRecordRepositoryPort);
  });

  const stateWritten = (): Array<[string, string]> =>
    repository.recordShippingNotice.mock.calls.map((c: unknown[]) => [
      c[1] as string,
      (c[2] as { state: string }).state,
    ]);

  it('should write a pending entry per connection', async () => {
    await service.markPending('ol_order_1', ['a', 'b']);
    expect(stateWritten()).toEqual([['a', 'pending'], ['b', 'pending']]);
  });

  it('should map relay outcomes onto the display states', async () => {
    await service.recordResults('ol_order_1', [
      { connectionId: 'applied', outcome: 'applied' },
      { connectionId: 'rejected', outcome: 'rejected', detail: 'Allegro 422' },
      { connectionId: 'nocap', outcome: 'unsupported', unsupportedReason: 'no-capability' },
      { connectionId: 'unresolved', outcome: 'unsupported', unsupportedReason: 'adapter-unresolved' },
    ]);
    expect(stateWritten()).toEqual([
      ['applied', 'ok'],
      ['rejected', 'rejected'],
      ['nocap', 'unsupported'],
      ['unresolved', 'rejected'],
    ]);
  });

  it('should keep the detail for a rejection and drop it for everything else', async () => {
    await service.recordResults('ol_order_1', [
      { connectionId: 'r', outcome: 'rejected', detail: 'Allegro 422' },
      { connectionId: 'u', outcome: 'unsupported', unsupportedReason: 'no-capability', detail: 'no cap' },
    ]);
    const details = repository.recordShippingNotice.mock.calls.map(
      (c: unknown[]) => (c[2] as { detail?: string }).detail
    );
    expect(details).toEqual(['Allegro 422', undefined]);
  });

  it('should keep the warning of an applied write so the operator sees what is still missing (#4448)', async () => {
    await service.recordResults('ol_order_1', [
      { connectionId: 'ps', outcome: 'applied', warning: 'carrier-not-mapped' },
      { connectionId: 'r', outcome: 'rejected', detail: 'x', warning: 'carrier-not-mapped' },
    ]);
    const warnings = repository.recordShippingNotice.mock.calls.map(
      (c: unknown[]) => (c[2] as { warning?: string }).warning
    );
    expect(warnings).toEqual(['carrier-not-mapped', undefined]);
  });

  it('should flag only the ok entries of a notice sent without a tracking number (#4465)', async () => {
    await service.recordResults(
      'ol_order_1',
      [
        { connectionId: 'ok', outcome: 'applied' },
        { connectionId: 'r', outcome: 'rejected', detail: 'x' },
      ],
      { withoutTracking: true }
    );
    const flags = repository.recordShippingNotice.mock.calls.map(
      (c: unknown[]) => (c[2] as { withoutTracking?: true }).withoutTracking
    );
    expect(flags).toEqual([true, undefined]);
  });

  it('should write a retry entry per connection', async () => {
    await service.markRetrying('ol_order_1', ['a']);
    expect(stateWritten()).toEqual([['a', 'retry']]);
  });

  it('should swallow a failed write so recording never changes the relay', async () => {
    repository.recordShippingNotice.mockRejectedValue(new Error('db down'));
    await expect(service.markPending('ol_order_1', ['a', 'b'])).resolves.toBeUndefined();
    expect(repository.recordShippingNotice).toHaveBeenCalledTimes(2);
  });

  it('should store a parcel link answer through its own write, and swallow a failure (#4692)', async () => {
    const entry = { state: 'linked' as const, at: 't', linkCheck: { waybills: ['1'], checks: 1 } };
    await service.recordParcelLink('ol_order_1', 'a', entry);
    expect(repository.recordParcelLink).toHaveBeenCalledWith('ol_order_1', 'a', entry);
    expect(repository.recordShippingNotice).not.toHaveBeenCalled();

    repository.recordParcelLink.mockRejectedValue(new Error('db down'));
    await expect(service.recordParcelLink('ol_order_1', 'a', entry)).resolves.toBeUndefined();
  });
});
