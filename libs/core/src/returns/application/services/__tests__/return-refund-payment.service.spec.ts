/**
 * Return Refund Payment Service - unit tests (#4695)
 *
 * The retry moves money and the source may have no idempotency key. So these
 * tests pin when it is NOT sent.
 *
 * @module libs/core/src/returns/application/services/__tests__
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import { RefundPaymentRetryRefusedError, type SourceRefundPayment } from '@openlinker/core/orders';

import type { ReturnRecord } from '../../../domain/entities/return-record.entity';
import type { ReturnRepositoryPort } from '../../../domain/ports/return-repository.port';
import type { ReturnRefundPaymentTrace } from '../../../domain/types/return-refund-payment.types';
import { ReturnRefundPaymentService } from '../return-refund-payment.service';

const RETURN_ID = 'ol_return_1';
const NOW = new Date('2026-12-30T12:00:00.000Z');
const DECLINED_AT = new Date('2026-12-30T10:00:00.000Z');
const DECLINE_REF = `refund-1:${DECLINED_AT.toISOString()}`;

const payment = (overrides: Partial<SourceRefundPayment> = {}): SourceRefundPayment => ({
  providerRefundId: 'refund-1',
  state: 'declined',
  changedAt: DECLINED_AT,
  declineReason: 'MERCHANT_INSUFFICIENT_BALANCE',
  retryable: true,
  ...overrides,
});

const trace = (overrides: Partial<ReturnRefundPaymentTrace> = {}): ReturnRefundPaymentTrace => ({
  providerRefundId: null,
  retriedDeclineRef: null,
  retriedAt: null,
  ...overrides,
});

describe('ReturnRefundPaymentService', () => {
  let adapter: { readRefundPayment?: jest.Mock; retryRefundPayment?: jest.Mock };
  let repository: {
    findById: jest.Mock;
    findRefundPaymentTrace: jest.Mock;
    claimRefundPaymentRetry: jest.Mock;
    releaseRefundPaymentRetry: jest.Mock;
  };
  let integrations: { getCapabilityAdapter: jest.Mock };
  let service: ReturnRefundPaymentService;

  const record = (externalReturnId: string | null = 'EXT-RET-1'): ReturnRecord =>
    ({
      id: RETURN_ID,
      sourceConnectionId: 'conn-1',
      externalReturnId,
      externalOrderId: 'EXT-1',
    }) as ReturnRecord;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    adapter = {
      readRefundPayment: jest.fn().mockResolvedValue(payment()),
      retryRefundPayment: jest.fn().mockResolvedValue(undefined),
    };
    repository = {
      findById: jest.fn().mockResolvedValue(record()),
      findRefundPaymentTrace: jest.fn().mockResolvedValue(trace()),
      claimRefundPaymentRetry: jest.fn().mockResolvedValue(true),
      releaseRefundPaymentRetry: jest.fn().mockResolvedValue(undefined),
    };
    integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) };
    service = new ReturnRefundPaymentService(
      repository as unknown as ReturnRepositoryPort,
      integrations as unknown as IIntegrationsService
    );
  });

  afterEach(() => jest.useRealTimers());

  describe('getRefundPayment', () => {
    it('should show a declined payment that can be tried again, and send nothing', async () => {
      await expect(service.getRefundPayment(RETURN_ID)).resolves.toEqual({
        status: 'declined',
        retry: 'available',
        providerRefundId: 'refund-1',
        changedAt: DECLINED_AT,
        declineReason: 'MERCHANT_INSUFFICIENT_BALANCE',
      });
      expect(adapter.retryRefundPayment).not.toHaveBeenCalled();
      expect(repository.claimRefundPaymentRetry).not.toHaveBeenCalled();
    });

    it('should ask by the refund id that OpenLinker kept for a hand-recorded return', async () => {
      repository.findById.mockResolvedValue(record(null));
      repository.findRefundPaymentTrace.mockResolvedValue(trace({ providerRefundId: 'refund-9' }));
      await service.getRefundPayment(RETURN_ID);
      expect(adapter.readRefundPayment).toHaveBeenCalledWith({
        externalReturnId: null,
        externalOrderId: 'EXT-1',
        providerRefundId: 'refund-9',
      });
    });

    it.each([
      ['a retry of this decline was sent', trace({ retriedDeclineRef: DECLINE_REF })],
      [
        'any retry was sent a moment ago',
        trace({ retriedDeclineRef: 'other', retriedAt: new Date(NOW.getTime() - 60_000) }),
      ],
    ])('should say "sent" when %s', async (_name, held) => {
      repository.findRefundPaymentTrace.mockResolvedValue(held);
      await expect(service.getRefundPayment(RETURN_ID)).resolves.toMatchObject({ retry: 'sent' });
    });

    it('should not offer a retry when the connection cannot send one', async () => {
      delete adapter.retryRefundPayment;
      await expect(service.getRefundPayment(RETURN_ID)).resolves.toMatchObject({
        status: 'declined',
        retry: 'unavailable',
      });
    });

    it('should answer "unreadable" when the source does not answer', async () => {
      adapter.readRefundPayment?.mockRejectedValue(new Error('timeout'));
      await expect(service.getRefundPayment(RETURN_ID)).resolves.toMatchObject({
        status: 'unreadable',
        retry: 'unavailable',
      });
    });

    it('should answer "none" when the source holds no refund', async () => {
      adapter.readRefundPayment?.mockResolvedValue(null);
      await expect(service.getRefundPayment(RETURN_ID)).resolves.toMatchObject({ status: 'none' });
    });

    it('should not answer "none" when no id can name the refund', async () => {
      repository.findById.mockResolvedValue(record(null));
      await expect(service.getRefundPayment(RETURN_ID)).resolves.toMatchObject({
        status: 'unsupported',
      });
      expect(adapter.readRefundPayment).not.toHaveBeenCalled();
    });

    it('should throw for an unknown return', async () => {
      repository.findById.mockResolvedValue(null);
      await expect(service.getRefundPayment(RETURN_ID)).rejects.toMatchObject({
        name: 'ReturnNotFoundError',
      });
    });
  });

  describe('retryRefundPayment', () => {
    const retry = (): Promise<unknown> => service.retryRefundPayment(RETURN_ID, 'user-1');

    it('should claim this decline before the call, and call once', async () => {
      const order: string[] = [];
      repository.claimRefundPaymentRetry.mockImplementation(() => {
        order.push('claim');
        return Promise.resolve(true);
      });
      adapter.retryRefundPayment?.mockImplementation(() => {
        order.push('call');
        return Promise.resolve();
      });
      await expect(retry()).resolves.toMatchObject({ status: 'declined', retry: 'sent' });
      expect(order).toEqual(['claim', 'call']);
      expect(repository.claimRefundPaymentRetry).toHaveBeenCalledWith(RETURN_ID, {
        declineRef: DECLINE_REF,
        at: NOW,
        notSince: new Date(NOW.getTime() - 15 * 60_000),
      });
      expect(adapter.retryRefundPayment).toHaveBeenCalledWith({ providerRefundId: 'refund-1' });
    });

    it.each(['pending', 'refunded'] as const)(
      'should send nothing while the payment is %s',
      async (state) => {
        adapter.readRefundPayment?.mockResolvedValue(payment({ state }));
        await expect(retry()).rejects.toMatchObject({ reason: 'not-declined' });
        expect(adapter.retryRefundPayment).not.toHaveBeenCalled();
      }
    );

    it('should send nothing while the state is unknown', async () => {
      adapter.readRefundPayment?.mockRejectedValue(new Error('timeout'));
      await expect(retry()).rejects.toMatchObject({ reason: 'unreadable' });
      expect(repository.claimRefundPaymentRetry).not.toHaveBeenCalled();
      expect(adapter.retryRefundPayment).not.toHaveBeenCalled();
    });

    it('should send nothing when the claim is taken', async () => {
      repository.claimRefundPaymentRetry.mockResolvedValue(false);
      await expect(retry()).rejects.toMatchObject({ reason: 'already-sent' });
      expect(adapter.retryRefundPayment).not.toHaveBeenCalled();
    });

    it('should send nothing for a refund that the source cannot pay again', async () => {
      adapter.readRefundPayment?.mockResolvedValue(payment({ retryable: false }));
      await expect(retry()).rejects.toMatchObject({ reason: 'unsupported' });
      expect(adapter.retryRefundPayment).not.toHaveBeenCalled();
    });

    it('should send nothing on a connection that cannot send refunds', async () => {
      delete adapter.retryRefundPayment;
      await expect(retry()).rejects.toMatchObject({ reason: 'unsupported' });
    });

    it('should give the claim back after a refusal, with the words of the source', async () => {
      adapter.retryRefundPayment?.mockRejectedValue(
        new RefundPaymentRetryRefusedError('refund-1', 'Brak środków')
      );
      await expect(retry()).rejects.toMatchObject({
        reason: 'refused',
        providerMessage: 'Brak środków',
      });
      expect(repository.releaseRefundPaymentRetry).toHaveBeenCalledWith(RETURN_ID, DECLINE_REF);
    });

    it('should keep the claim after a lost answer', async () => {
      adapter.retryRefundPayment?.mockRejectedValue(new Error('socket hang up'));
      await expect(retry()).rejects.toMatchObject({ reason: 'in-doubt' });
      expect(repository.releaseRefundPaymentRetry).not.toHaveBeenCalled();
      expect(adapter.retryRefundPayment).toHaveBeenCalledTimes(1);
    });
  });
});
