import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import { DuplicateRefundRecordException } from '../../domain/exceptions/duplicate-refund-record.exception';
import type { SourceRefundObservation } from '../../domain/types/source-refund-observation.types';
import type { IOrderRecordService } from '../interfaces/order-record.service.interface';
import type { IOrderRefundRelayService } from '../interfaces/order-refund-relay.service.interface';
import type { IOrderRefundService } from '../interfaces/order-refund.service.interface';
import { OrderRefundObservationService } from './order-refund-observation.service';

const observation = (id: string, amount = '317.22'): SourceRefundObservation => ({
  externalRefundId: id,
  amount,
  currency: 'PLN',
  occurredAt: new Date('2026-11-16T20:44:36.650Z'),
});

describe('OrderRefundObservationService', () => {
  let listRefunds: jest.Mock;
  let integrations: jest.Mocked<Pick<IIntegrationsService, 'getCapabilityAdapter' | 'getAdapter'>>;
  // The connection and its adapter manifest, as `getAdapter` returns them (#4767).
  let connectionConfig: Record<string, unknown>;
  let declared: 'on' | 'off' | undefined;
  let mapping: jest.Mocked<Pick<IIdentifierMappingService, 'getInternalId'>>;
  let orderRecords: jest.Mocked<Pick<IOrderRecordService, 'getOrderRecord'>>;
  let refunds: jest.Mocked<Pick<IOrderRefundService, 'recordRefund'>>;
  let relay: { relayObservedRefunds: jest.Mock };
  let service: OrderRefundObservationService;
  const paidRecord = { sourceConnectionId: 'c1', paymentStatus: 'paid', syncStatus: [] };

  const originalFlag = process.env.OL_REFUND_OBSERVATION_ENABLED;
  afterEach(() => {
    if (originalFlag === undefined) delete process.env.OL_REFUND_OBSERVATION_ENABLED;
    else process.env.OL_REFUND_OBSERVATION_ENABLED = originalFlag;
  });

  beforeEach(() => {
    process.env.OL_REFUND_OBSERVATION_ENABLED = 'true';
    listRefunds = jest.fn().mockResolvedValue([observation('r1')]);
    connectionConfig = {};
    declared = 'off';
    integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue({ listRefunds }),
      getAdapter: jest.fn().mockImplementation(() =>
        Promise.resolve({
          connection: { config: connectionConfig },
          metadata: { refundObservationDefault: declared },
        })
      ),
    } as never;
    mapping = { getInternalId: jest.fn().mockResolvedValue('ol_order_1') };
    orderRecords = { getOrderRecord: jest.fn().mockResolvedValue(paidRecord) } as never;
    refunds = { recordRefund: jest.fn().mockResolvedValue({}) };
    relay = { relayObservedRefunds: jest.fn().mockResolvedValue({}) };
    service = new OrderRefundObservationService(
      integrations as unknown as IIntegrationsService,
      mapping as unknown as IIdentifierMappingService,
      orderRecords as unknown as IOrderRecordService,
      refunds as unknown as IOrderRefundService,
      relay as unknown as IOrderRefundRelayService
    );
  });

  it('should record an observed refund out of band under a connection-scoped key', async () => {
    const result = await service.observeSourceRefunds('c1', 'ext-1');

    expect(result).toMatchObject({ observed: 1, recorded: 1, alreadyRecorded: 0, rejected: 0 });
    // #4624 E2: what was recorded is handed on, so the order's returns can be settled.
    expect(result.internalOrderId).toEqual(expect.any(String));
    expect(result.refunds).toHaveLength(1);
    expect(refunds.recordRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        internalOrderId: 'ol_order_1',
        amount: '317.22',
        currency: 'PLN',
        idempotencyKey: 'observed:c1:r1',
        executedBy: 'operator_out_of_band',
      })
    );
  });

  it('should count a duplicate as already recorded when the poll sees the same refund again', async () => {
    refunds.recordRefund.mockRejectedValue(new DuplicateRefundRecordException('ol_order_1', 'k'));

    const result = await service.observeSourceRefunds('c1', 'ext-1');

    expect(result).toMatchObject({ observed: 1, recorded: 0, alreadyRecorded: 1, rejected: 0 });
  });

  it('should keep going and count a rejection when one refund cannot be recorded', async () => {
    listRefunds.mockResolvedValue([observation('r1'), observation('r2', '1.00')]);
    refunds.recordRefund.mockRejectedValueOnce(new Error('currency mismatch'));

    const result = await service.observeSourceRefunds('c1', 'ext-1');

    expect(result).toMatchObject({ observed: 2, recorded: 1, alreadyRecorded: 0, rejected: 1 });
    expect(result.refunds).toHaveLength(1);
  });

  it('should not call the channel when the order is unknown, unpaid or from another source', async () => {
    mapping.getInternalId.mockResolvedValueOnce(null);
    await service.observeSourceRefunds('c1', 'ext-1');
    orderRecords.getOrderRecord.mockResolvedValueOnce({
      sourceConnectionId: 'c1',
      paymentStatus: 'awaiting',
    } as never);
    await service.observeSourceRefunds('c1', 'ext-1');
    orderRecords.getOrderRecord.mockResolvedValueOnce({
      sourceConnectionId: 'other',
      paymentStatus: 'paid',
    } as never);
    await service.observeSourceRefunds('c1', 'ext-1');

    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
  });

  it('should do nothing when the source cannot report refunds', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({} as never);

    const result = await service.observeSourceRefunds('c1', 'ext-1');

    expect(result.observed).toBe(0);
    expect(refunds.recordRefund).not.toHaveBeenCalled();
  });

  it('should relay both newly recorded and already recorded refunds, so a missed relay is retried', async () => {
    listRefunds.mockResolvedValue([observation('r1'), observation('r2')]);
    refunds.recordRefund
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new DuplicateRefundRecordException('ol_order_1', 'k'));

    await service.observeSourceRefunds('c1', 'ext-1');

    expect(relay.relayObservedRefunds).toHaveBeenCalledWith(
      expect.objectContaining({
        internalOrderId: 'ol_order_1',
        sourceConnectionId: 'c1',
        observations: [
          expect.objectContaining({ externalRefundId: 'r1' }),
          expect.objectContaining({ externalRefundId: 'r2' }),
        ],
      })
    );
  });

  it('should not relay a refund that could not be recorded', async () => {
    refunds.recordRefund.mockRejectedValue(new Error('currency mismatch'));

    await service.observeSourceRefunds('c1', 'ext-1');

    expect(relay.relayObservedRefunds).not.toHaveBeenCalled();
  });

  it('should still report the observation when the relay throws', async () => {
    relay.relayObservedRefunds.mockRejectedValue(new Error('boom'));

    const result = await service.observeSourceRefunds('c1', 'ext-1');

    expect(result.recorded).toBe(1);
  });

  it('should do nothing and call no channel when the switch is off (the default)', async () => {
    delete process.env.OL_REFUND_OBSERVATION_ENABLED;

    const result = await service.observeSourceRefunds('c1', 'ext-1');

    expect(result).toEqual({ observed: 0, recorded: 0, alreadyRecorded: 0, rejected: 0 });
    expect(listRefunds).not.toHaveBeenCalled();
    expect(mapping.getInternalId).not.toHaveBeenCalled();
  });

  describe('per-connection switch (#4767)', () => {
    beforeEach(() => {
      delete process.env.OL_REFUND_OBSERVATION_ENABLED;
    });

    it('should observe without the env flag when the adapter declares the read on by default', async () => {
      declared = 'on';

      const result = await service.observeSourceRefunds('c1', 'ext-1');

      expect(result.recorded).toBe(1);
    });

    it('should observe when the connection turns the read on for an adapter whose default is off', async () => {
      connectionConfig = { refundObservation: true };

      const result = await service.observeSourceRefunds('c1', 'ext-1');

      expect(result.recorded).toBe(1);
    });

    it('should not observe when the connection turns the read off, even with the env flag and an on default', async () => {
      process.env.OL_REFUND_OBSERVATION_ENABLED = 'true';
      declared = 'on';
      connectionConfig = { refundObservation: false };

      const result = await service.observeSourceRefunds('c1', 'ext-1');

      expect(result.observed).toBe(0);
      expect(mapping.getInternalId).not.toHaveBeenCalled();
    });

    it('should keep the env flag working for an adapter that declares nothing', async () => {
      process.env.OL_REFUND_OBSERVATION_ENABLED = 'true';
      declared = undefined;

      const result = await service.observeSourceRefunds('c1', 'ext-1');

      expect(result.recorded).toBe(1);
    });

    it('should read a cleared setting (null) as no choice', async () => {
      declared = 'on';
      connectionConfig = { refundObservation: null };

      const result = await service.observeSourceRefunds('c1', 'ext-1');

      expect(result.recorded).toBe(1);
    });
  });

  it('should report a refund read failure as nothing observed instead of throwing', async () => {
    listRefunds.mockRejectedValue(new Error('403 payments scope'));

    const first = await service.observeSourceRefunds('c1', 'ext-1');
    const second = await service.observeSourceRefunds('c1', 'ext-2');

    expect(first.observed).toBe(0);
    expect(second.observed).toBe(0);
    expect(refunds.recordRefund).not.toHaveBeenCalled();
  });
});
