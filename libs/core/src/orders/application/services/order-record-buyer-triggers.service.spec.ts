/**
 * OrderRecordService buyer-email trigger tests (#3554)
 *
 * T9 `order.received`, T10 `order.shipped` and T11 `order.document_issued` fire
 * from this service, best-effort, and `order.shipped` only on the guarded
 * transition write.
 *
 * @module application/services
 */
import { OrderRecordService } from './order-record.service';
import type { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import { OrderRecord } from '../../domain/entities/order-record.entity';
import type { IOrderFxStampService } from '../interfaces/order-fx-stamp.service.interface';
import type { OrderLineItemRepositoryPort } from '../../domain/ports/order-line-item-repository.port';
import type { IReportingCurrencySettingsService } from '@openlinker/core/currency';
import type { IAutomationTriggerEmissionService } from '@openlinker/core/automation';
import type { OrderCancellationSignalRepositoryPort } from '../../domain/ports/order-cancellation-signal-repository.port';

const ORDER_ID = 'ol_order_buyer_triggers_001';

function buildRecord(packedAt: Date | null, packedByUserId: string | null): OrderRecord {
  return new OrderRecord(
    ORDER_ID,
    'ol_customer_001',
    'conn-source-001',
    'event-001',
    {},
    [],
    'ready',
    new Date('2026-04-01T00:00:00Z'),
    new Date('2026-04-01T00:00:00Z'),
    [],
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    packedAt,
    packedByUserId
  );
}

describe('OrderRecordService — buyer-email triggers (#3554)', () => {
  let repository: jest.Mocked<
    Pick<OrderRecordRepositoryPort, 'updateFulfillmentState' | 'findById' | 'claimShippedNotification' | 'enterDelivered'>
  >;
  let emit: jest.Mock;
  let service: OrderRecordService;

  beforeEach(() => {
    repository = {
      updateFulfillmentState: jest.fn(),
      findById: jest.fn(),
      claimShippedNotification: jest.fn().mockResolvedValue(true),
      enterDelivered: jest.fn().mockResolvedValue(false),
    };
    emit = jest
      .fn()
      .mockResolvedValue({ firedRuleIds: [], alreadyFiredRuleIds: [], evaluatedRuleCount: 0 });
    service = new OrderRecordService(
      repository as unknown as OrderRecordRepositoryPort,
      { stampOnIngestion: jest.fn() } as unknown as IOrderFxStampService,
      {} as unknown as OrderLineItemRepositoryPort,
      {} as unknown as IReportingCurrencySettingsService,
      { emit } as unknown as IAutomationTriggerEmissionService,
      { record: jest.fn(), consume: jest.fn() } as unknown as OrderCancellationSignalRepositoryPort
    );
  });

  it('should fire order.shipped when the order is shipped and its tracking number is known', async () => {
    repository.findById.mockResolvedValue(buildRecord(null, null));

    await service.updateFulfillmentState(ORDER_ID, 'dispatched', { readyToAnnounce: true });

    expect(repository.claimShippedNotification).toHaveBeenCalledWith(ORDER_ID);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: 'order.shipped',
        facts: expect.objectContaining({ subjectKind: 'order', subjectId: ORDER_ID }),
      })
    );
  });

  it('should not fire order.shipped when the order already announced it', async () => {
    repository.claimShippedNotification.mockResolvedValue(false);

    await service.updateFulfillmentState(ORDER_ID, 'delivered');

    expect(emit).not.toHaveBeenCalled();
  });

  it('should wait for the tracking number before announcing a dispatched order', async () => {
    await service.updateFulfillmentState(ORDER_ID, 'dispatched', { readyToAnnounce: false });

    expect(repository.claimShippedNotification).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('should announce a delivered order even without a tracking number', async () => {
    repository.findById.mockResolvedValue(buildRecord(null, null));

    await service.updateFulfillmentState(ORDER_ID, 'delivered', { readyToAnnounce: false });

    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'order.shipped' }));
  });

  it('should not touch the shipped claim for a state that is not shipped', async () => {
    await service.updateFulfillmentState(ORDER_ID, 'not-shipped');

    expect(repository.claimShippedNotification).not.toHaveBeenCalled();
  });

  it('should announce through notifyShippedIfPending once the wait is over, and never throw', async () => {
    repository.findById.mockResolvedValue(buildRecord(null, null));
    await service.notifyShippedIfPending(ORDER_ID);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'order.shipped' }));

    repository.claimShippedNotification.mockRejectedValue(new Error('db down'));
    await expect(service.notifyShippedIfPending(ORDER_ID)).resolves.toBeUndefined();
  });

  it('should swallow a failed emission so the shipment projection is not failed', async () => {
    repository.updateFulfillmentState.mockResolvedValue(true);
    repository.findById.mockResolvedValue(buildRecord(null, null));
    emit.mockRejectedValue(new Error('rules table down'));

    await expect(service.updateFulfillmentState(ORDER_ID, 'dispatched')).resolves.toBeUndefined();
  });

  it('should fire order.received dated by the placement, evaluated at the ingestion instant', async () => {
    const at = new Date('2026-10-29T10:00:00Z');
    const placedAt = new Date('2026-03-15T08:00:00Z');
    const base = buildRecord(null, null);
    const record = Object.assign(Object.create(Object.getPrototypeOf(base)), base, {
      placedAt,
    }) as OrderRecord;

    await service.notifyOrderReceived(record, at);

    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: 'order.received',
        now: at,
        facts: expect.objectContaining({ occurredAt: placedAt }),
      })
    );
  });

  it('should date order.received by createdAt when the source reported no placement', async () => {
    await service.notifyOrderReceived(buildRecord(null, null), new Date('2026-10-29T10:00:00Z'));

    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        facts: expect.objectContaining({ occurredAt: new Date('2026-04-01T00:00:00Z') }),
      })
    );
  });

  it('should fire order.document_issued for an existing order and do nothing for a missing one', async () => {
    const at = new Date('2026-10-29T11:00:00Z');
    repository.findById.mockResolvedValueOnce(buildRecord(null, null)).mockResolvedValueOnce(null);

    await service.notifyDocumentIssued(ORDER_ID, at);
    await service.notifyDocumentIssued('ol_order_missing', at);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: 'order.document_issued', now: at })
    );
  });

  describe('order.paid, order.cancelled and order.delivered (#4472)', () => {
    const NOW = new Date('2026-12-17T10:00:00Z');
    const PLACED = new Date('2026-12-01T08:00:00Z');

    function withFields(fields: Record<string, unknown>): OrderRecord {
      const base = buildRecord(null, null);
      return Object.assign(Object.create(Object.getPrototypeOf(base)), base, {
        placedAt: PLACED,
        ...fields,
      }) as OrderRecord;
    }
    const triggers = (): string[] =>
      (emit.mock.calls as Array<[{ trigger: string }]>).map(([input]) => input.trigger);

    it('should fire order.paid when an ingestion moves the order from awaiting to paid', async () => {
      const before = withFields({ orderSnapshot: { paymentStatus: 'awaiting' } });
      const after = withFields({ orderSnapshot: { paymentStatus: 'paid' } });

      await service.notifyIngestionTransitions(before, after, NOW);

      expect(emit).toHaveBeenCalledWith(
        expect.objectContaining({
          trigger: 'order.paid',
          facts: expect.objectContaining({ occurredAt: NOW }),
        })
      );
    });

    it('should not fire order.paid again when a re-poll finds the order already paid', async () => {
      const paid = withFields({ orderSnapshot: { paymentStatus: 'paid' } });

      await service.notifyIngestionTransitions(paid, paid, NOW);

      expect(emit).not.toHaveBeenCalled();
    });

    it('should date a first ingestion by the placement so a back catalogue does not fire', async () => {
      const after = withFields({
        orderSnapshot: { paymentStatus: 'paid' },
        cancelledAt: new Date('2026-12-02T00:00:00Z'),
      });

      await service.notifyIngestionTransitions(null, after, NOW);

      expect(triggers()).toEqual(['order.paid', 'order.cancelled']);
      for (const [call] of emit.mock.calls as Array<[{ facts: { occurredAt: Date } }]>) {
        expect(call.facts.occurredAt).toEqual(PLACED);
      }
    });

    it('should fire order.cancelled only on the call that stamped the cancellation', async () => {
      const markCancelled = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      (repository as unknown as { markCancelled: jest.Mock }).markCancelled = markCancelled;
      repository.findById.mockResolvedValue(withFields({}));

      await service.markCancelled(ORDER_ID, NOW);
      await service.markCancelled(ORDER_ID, NOW);

      expect(triggers()).toEqual(['order.cancelled']);
    });

    it('should fire order.delivered once, on the write that entered delivered', async () => {
      repository.findById.mockResolvedValue(withFields({}));
      repository.claimShippedNotification.mockResolvedValue(false);
      repository.enterDelivered.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      await service.updateFulfillmentState(ORDER_ID, 'delivered');
      await service.updateFulfillmentState(ORDER_ID, 'delivered');

      expect(triggers()).toEqual(['order.delivered']);
    });

    it('should not try to enter delivered for any other state', async () => {
      await service.updateFulfillmentState(ORDER_ID, 'dispatched', { readyToAnnounce: false });

      expect(repository.enterDelivered).not.toHaveBeenCalled();
    });
  });
});
