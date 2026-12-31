/**
 * Return Refund Service Tests (#2371, `W2-34`, ADR-056)
 *
 * Covers the six rules the service header states, and the four acceptance
 * criteria the issue names — most importantly the ORDERING (the attempt is
 * persisted before the provider call, asserted with a throwing fake executor)
 * and the fact that the no-executor path never claims `in_doubt`.
 *
 * @module libs/core/src/returns/application/services/__tests__
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import {
  RefundCeilingExceededException,
  type RefundCeilingContext,
  type RefundExecutionResult,
  type RefundExecutor,
} from '@openlinker/core/orders';
import type { SyncLockPort } from '@openlinker/core/sync';

import { ReturnLine } from '../../../domain/entities/return-line.entity';
import { ReturnRecord } from '../../../domain/entities/return-record.entity';
import { ReturnNotAttributedError } from '../../../domain/exceptions/return-not-attributed.error';
import { ReturnRefundBlockedError } from '../../../domain/exceptions/return-refund-blocked.error';
import { ReturnRefundContendedError } from '../../../domain/exceptions/return-refund-contended.error';
import { ReturnRefundObservationInvalidError } from '../../../domain/exceptions/return-refund-observation-invalid.error';
import type { ReturnRepositoryPort } from '../../../domain/ports/return-repository.port';
import type { ReturnMoneyState } from '../../../domain/types/return-line.types';
import { ReturnRefundService } from '../return-refund.service';
import type { IReturnsService } from '../returns.service.interface';

const RETURN_ID = 'ol_return_1';
const ORDER_ID = 'ol_order_1';
const CONNECTION_ID = 'conn-1';
const LINE_ID = 'line-1';
const PROVIDER_INSTANT = new Date('2026-08-26T10:00:00.000Z');

function buildLine(moneyState: ReturnMoneyState = 'not_refundable'): ReturnLine {
  return new ReturnLine(
    LINE_ID,
    RETURN_ID,
    0,
    null,
    null,
    null,
    null,
    null,
    'SKU-1',
    'Widget',
    'withdrawal',
    2,
    2,
    0,
    0,
    'received',
    moneyState,
    null,
    null,
    null,
    null,
    new Date(),
    new Date()
  );
}

function buildReturn(overrides: { internalOrderId?: string | null } = {}): ReturnRecord {
  return new ReturnRecord(
    RETURN_ID,
    CONNECTION_ID,
    'ext-return-1',
    overrides.internalOrderId === undefined ? ORDER_ID : overrides.internalOrderId,
    'ext-order-1',
    'source_ingested',
    'DELIVERED',
    null,
    null,
    null,
    null,
    null,
    new Date(),
    new Date(),
    [buildLine()]
  );
}

const INPUT = {
  amount: '19.99',
  currency: 'PLN',
  reason: 'withdrawal' as const,
  note: null,
};

describe('ReturnRefundService', () => {
  let repository: jest.Mocked<ReturnRepositoryPort>;
  let returns: jest.Mocked<IReturnsService>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let lock: jest.Mocked<SyncLockPort>;
  let service: ReturnRefundService;

  /** Records the order of the two calls the ADR-056 ordering is about. */
  let callOrder: string[];

  beforeEach(() => {
    callOrder = [];

    repository = {
      findById: jest.fn().mockResolvedValue(buildReturn()),
      claimRefundAttempt: jest.fn().mockImplementation(() => {
        callOrder.push('claim');
        return Promise.resolve([LINE_ID]);
      }),
      settleRefundState: jest.fn().mockResolvedValue(1),
      listLineMoneyStates: jest.fn().mockResolvedValue(['not_refundable']),
      recordProviderRefund: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<ReturnRepositoryPort>;

    returns = {
      assertAttributedForTrigger: jest.fn().mockResolvedValue(buildReturn()),
    } as unknown as jest.Mocked<IReturnsService>;

    integrations = {
      // No adapter satisfies `isRefundExecutor` unless a test supplies one.
      getCapabilityAdapter: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<IIntegrationsService>;

    lock = {
      acquire: jest.fn().mockResolvedValue('token-1'),
      release: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<SyncLockPort>;

    service = new ReturnRefundService(repository, returns, integrations, lock);
  });

  function withExecutor(behaviour: () => Promise<RefundExecutionResult>): jest.Mock {
    const executeRefund = jest.fn().mockImplementation(() => {
      callOrder.push('execute');
      return behaviour();
    });
    const executor: RefundExecutor = { executeRefund };
    integrations.getCapabilityAdapter = jest.fn().mockResolvedValue(executor);
    return executeRefund;
  }

  describe('triggerRefund — the ADR-056 attempted-predicate ordering', () => {
    it('should persist the attempt BEFORE calling the executor when the executor throws', async () => {
      withExecutor(() => Promise.reject(new Error('gateway timeout')));

      const result = await service.triggerRefund(RETURN_ID, INPUT);

      // The whole point: the claim resolved first, so a process dying mid-call
      // leaves a durable record rather than silence.
      expect(callOrder).toEqual(['claim', 'execute']);
      expect(repository.claimRefundAttempt).toHaveBeenCalledWith(
        RETURN_ID,
        'in_doubt',
        expect.any(Date)
      );
      expect(result.moneyState).toBe('in_doubt');
      // No money is claimed to have moved, so nothing is proposed for recording.
      expect(result.refundRecordIntent).toBeNull();
    });

    it('should claim `triggered` and never `in_doubt` when no executor exists', async () => {
      const result = await service.triggerRefund(RETURN_ID, INPUT);

      // The only path reachable today: nothing crossed a boundary, so asserting
      // doubt would be a false statement about the operator's money.
      expect(repository.claimRefundAttempt).toHaveBeenCalledWith(
        RETURN_ID,
        'triggered',
        expect.any(Date)
      );
      expect(repository.claimRefundAttempt).not.toHaveBeenCalledWith(
        RETURN_ID,
        'in_doubt',
        expect.any(Date)
      );
      // Nothing to settle — the claim already landed on the final state.
      expect(repository.settleRefundState).not.toHaveBeenCalled();
      expect(result.moneyState).toBe('triggered');
    });

    it('should report an out-of-band record intent when no executor exists', async () => {
      const result = await service.triggerRefund(RETURN_ID, INPUT);

      expect(result.refundRecordIntent).toEqual({
        returnId: RETURN_ID,
        internalOrderId: ORDER_ID,
        amount: '19.99',
        currency: 'PLN',
        reason: 'withdrawal',
        note: null,
        executedBy: 'operator_out_of_band',
        recordedAt: expect.any(Date),
        providerRefundId: null,
        sourceConnectionId: 'conn-1',
      });
    });
  });

  describe('triggerRefund - an exchange on the return (#4624 E5)', () => {
    const exchanged = (externalOrderId: string | null): ReturnRecord =>
      Object.assign(buildReturn(), {
        exchange: { connectionId: 'ps', externalOrderId, requestedAt: new Date(), createdAt: null },
      });

    it('should refuse and claim nothing when the replacement order is not on record', async () => {
      returns.assertAttributedForTrigger.mockResolvedValue(exchanged(null));

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toMatchObject({
        name: 'ReturnRefundBlockedError',
        reason: 'exchange-pending',
      });
      expect(repository.claimRefundAttempt).not.toHaveBeenCalled();
    });

    it('should refund the price difference when the replacement order exists', async () => {
      returns.assertAttributedForTrigger.mockResolvedValue(exchanged('PS-77'));

      const result = await service.triggerRefund(RETURN_ID, INPUT);

      expect(result.moneyState).toBe('triggered');
    });
  });

  describe('triggerRefund - order refund ceiling (#3289)', () => {
    const FULL_ORDER: RefundCeilingContext = {
      order: { totalAmount: 100, currency: 'PLN', taxTreatment: null, totalTaxTreatment: null },
      alreadyRefunded: { count: 1, totalAmount: '95.00', currency: 'PLN' },
    };

    it('should refuse before the lock, the executor and the claim when the order would be over-refunded', async () => {
      const executeRefund = withExecutor(() => Promise.resolve({ outcome: 'refunded' } as never));

      await expect(
        service.triggerRefund(RETURN_ID, { ...INPUT, refundCeilingContext: FULL_ORDER })
      ).rejects.toBeInstanceOf(RefundCeilingExceededException);

      expect(lock.acquire).not.toHaveBeenCalled();
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(repository.claimRefundAttempt).not.toHaveBeenCalled();
      expect(executeRefund).not.toHaveBeenCalled();
    });

    it('should proceed and warn refund_ceiling_exceeded_acknowledged when the excess is acknowledged', async () => {
      const warn = jest.spyOn(
        (service as unknown as { logger: { warn: (m: string) => void } }).logger,
        'warn'
      );

      const result = await service.triggerRefund(RETURN_ID, {
        ...INPUT,
        refundCeilingContext: FULL_ORDER,
        acknowledgeAboveCeiling: true,
      });

      expect(repository.claimRefundAttempt).toHaveBeenCalled();
      expect(result.refundCeiling.status).toBe('exceeded');
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('refund_ceiling_exceeded_acknowledged')
      );
    });

    it('should proceed with an explicit unknown verdict when no context is supplied', async () => {
      const warn = jest.spyOn(
        (service as unknown as { logger: { warn: (m: string) => void } }).logger,
        'warn'
      );

      const result = await service.triggerRefund(RETURN_ID, INPUT);

      expect(result.refundCeiling).toEqual({ status: 'unknown', reason: 'order-unresolved' });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('refund_ceiling_unknown'));
    });

    it('should refuse an amount with more decimals than the currency allows before anything is claimed (R-18)', async () => {
      await expect(
        service.triggerRefund(RETURN_ID, { ...INPUT, amount: '5.123', currency: 'PLN' })
      ).rejects.toMatchObject({ code: 'refund_amount_precision' });

      expect(repository.claimRefundAttempt).not.toHaveBeenCalled();
    });

    it('should report a within verdict when the refund fits', async () => {
      const result = await service.triggerRefund(RETURN_ID, {
        ...INPUT,
        amount: '5.00',
        refundCeilingContext: FULL_ORDER,
      });
      expect(result.refundCeiling.status).toBe('within');
    });
  });

  describe('triggerRefund — refusals', () => {
    it('should refuse an orphan return before writing anything', async () => {
      returns.assertAttributedForTrigger = jest
        .fn()
        .mockRejectedValue(new ReturnNotAttributedError(RETURN_ID, 'refund'));

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toBeInstanceOf(
        ReturnNotAttributedError
      );

      expect(lock.acquire).not.toHaveBeenCalled();
      expect(repository.claimRefundAttempt).not.toHaveBeenCalled();
    });

    it('should refuse a contended attempt before reaching the executor', async () => {
      const executeRefund = withExecutor(() =>
        Promise.resolve({
          outcome: 'refunded',
          providerRefundId: null,
          refundedAt: PROVIDER_INSTANT,
          providerMessage: null,
        })
      );
      lock.acquire = jest.fn().mockResolvedValue(null);

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toBeInstanceOf(
        ReturnRefundContendedError
      );

      expect(executeRefund).not.toHaveBeenCalled();
      expect(repository.claimRefundAttempt).not.toHaveBeenCalled();
    });

    it("should keep the source's refund id, so that its payment can be asked about", async () => {
      withExecutor(() =>
        Promise.resolve({
          outcome: 'accepted',
          providerRefundId: 'refund-1',
          refundedAt: null,
          providerMessage: null,
        })
      );
      await service.triggerRefund(RETURN_ID, INPUT);
      expect(repository.recordProviderRefund).toHaveBeenCalledWith(RETURN_ID, 'refund-1');
    });

    it('should not fail a sent refund when its id cannot be saved', async () => {
      repository.recordProviderRefund = jest.fn().mockRejectedValue(new Error('db'));
      withExecutor(() =>
        Promise.resolve({
          outcome: 'accepted',
          providerRefundId: 'refund-1',
          refundedAt: null,
          providerMessage: null,
        })
      );
      await expect(service.triggerRefund(RETURN_ID, INPUT)).resolves.toMatchObject({
        moneyState: 'triggered',
      });
    });

    it('should refuse a second attempt once a line is in doubt, naming the reason', async () => {
      repository.claimRefundAttempt = jest.fn().mockResolvedValue([]);
      repository.listLineMoneyStates = jest.fn().mockResolvedValue(['in_doubt']);

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toMatchObject({
        name: 'ReturnRefundBlockedError',
        reason: 'outstanding-in-doubt',
      });
    });

    it('should refuse an already-attempted return with its own reason', async () => {
      repository.claimRefundAttempt = jest.fn().mockResolvedValue([]);
      repository.listLineMoneyStates = jest.fn().mockResolvedValue(['triggered']);

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toMatchObject({
        reason: 'already-attempted',
      });
    });

    it('should refuse a return with no lines with its own reason', async () => {
      repository.claimRefundAttempt = jest.fn().mockResolvedValue([]);
      repository.listLineMoneyStates = jest.fn().mockResolvedValue([]);

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toMatchObject({
        reason: 'no-lines',
      });
      expect(ReturnRefundBlockedError).toBeDefined();
    });

    it('should release the lock even when the attempt is refused', async () => {
      repository.claimRefundAttempt = jest.fn().mockResolvedValue([]);

      await expect(service.triggerRefund(RETURN_ID, INPUT)).rejects.toBeInstanceOf(
        ReturnRefundBlockedError
      );

      expect(lock.release).toHaveBeenCalledWith(`return:refund:${RETURN_ID}`, 'token-1');
    });
  });

  describe('triggerRefund — executor outcomes', () => {
    it('should settle `refunded` when the source reported its own instant', async () => {
      withExecutor(() =>
        Promise.resolve({
          outcome: 'refunded',
          providerRefundId: 'prov-1',
          refundedAt: PROVIDER_INSTANT,
          providerMessage: null,
        })
      );

      const result = await service.triggerRefund(RETURN_ID, INPUT);

      expect(result.moneyState).toBe('refunded');
      expect(repository.settleRefundState).toHaveBeenCalledWith(RETURN_ID, [LINE_ID], 'refunded', [
        'in_doubt',
      ]);
      expect(result.refundRecordIntent).toMatchObject({
        executedBy: 'refund_executor',
        recordedAt: PROVIDER_INSTANT,
        providerRefundId: 'prov-1',
      });
    });

    it('should downgrade a `refunded` claim carrying no instant to `triggered`', async () => {
      withExecutor(() =>
        Promise.resolve({
          outcome: 'refunded',
          providerRefundId: null,
          refundedAt: null,
          providerMessage: null,
        })
      );

      const result = await service.triggerRefund(RETURN_ID, INPUT);

      // OL's clock may never stand in for a channel-reported fact.
      expect(result.moneyState).toBe('triggered');
    });

    it('should settle `denied` and propose no record when the source refused', async () => {
      withExecutor(() =>
        Promise.resolve({
          outcome: 'denied',
          providerRefundId: null,
          refundedAt: null,
          providerMessage: 'refund window closed',
        })
      );

      const result = await service.triggerRefund(RETURN_ID, INPUT);

      expect(result.moneyState).toBe('denied');
      expect(result.refundRecordIntent).toBeNull();
      expect(result.providerMessage).toBe('refund window closed');
    });

    it('should send a deterministic idempotency key built from the claimed attempt', async () => {
      const executeRefund = withExecutor(() =>
        Promise.resolve({
          outcome: 'accepted',
          providerRefundId: null,
          refundedAt: null,
          providerMessage: null,
        })
      );

      await service.triggerRefund(RETURN_ID, INPUT);

      expect(executeRefund).toHaveBeenCalledWith(
        expect.objectContaining({
          externalOrderId: 'ext-order-1',
          externalReturnId: 'ext-return-1',
          idempotencyKey: `refund:${RETURN_ID}:${LINE_ID}`,
        })
      );
    });
  });

  describe('recordRefundObservation', () => {
    it('should refuse a `refunded` observation with no source instant', async () => {
      await expect(
        service.recordRefundObservation(RETURN_ID, { observedState: 'refunded' })
      ).rejects.toBeInstanceOf(ReturnRefundObservationInvalidError);

      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });

    it('should record `refunded` when the source instant is supplied', async () => {
      await service.recordRefundObservation(RETURN_ID, {
        observedState: 'refunded',
        observedAt: PROVIDER_INSTANT,
      });

      // The observation may resolve a line an attempt left `triggered` as well
      // as one left `in_doubt` — and must never re-open a settled `refunded`.
      expect(repository.settleRefundState).toHaveBeenCalledWith(RETURN_ID, [LINE_ID], 'refunded', [
        'triggered',
        'in_doubt',
      ]);
    });

    it('should refuse a contended observation rather than racing a live trigger', async () => {
      // The observation writes the same column the trigger claims, so it takes
      // the same per-return lock.
      lock.acquire = jest.fn().mockResolvedValue(null);

      await expect(
        service.recordRefundObservation(RETURN_ID, { observedState: 'denied' })
      ).rejects.toBeInstanceOf(ReturnRefundContendedError);

      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });

    it('should not report success when the observation matched no standing attempt', async () => {
      // The source reported an outcome for a return OL never triggered. Nothing
      // changed, and saying nothing would be the silent decline RULE 6 forbids.
      repository.settleRefundState = jest.fn().mockResolvedValue(0);
      const warn = jest
        .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn')
        .mockImplementation(() => undefined);

      await service.recordRefundObservation(RETURN_ID, { observedState: 'denied' });

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('no line was awaiting an outcome'));
    });

    it('should clear the block on a terminal `denied` so another attempt is permitted', async () => {
      await service.recordRefundObservation(RETURN_ID, { observedState: 'denied' });

      expect(repository.settleRefundState).toHaveBeenCalledWith(RETURN_ID, [LINE_ID], 'denied', [
        'triggered',
        'in_doubt',
      ]);
    });
  });

  describe('settleFromSource - the channel settled the whole return (#3449)', () => {
    beforeEach(() => {
      repository.findById = jest.fn().mockResolvedValue(
        Object.assign(Object.create(ReturnRecord.prototype), buildReturn(), {
          lines: [buildLine()],
          declinedAt: null,
        })
      );
    });

    it('should move every line to refunded with the channel instant, including an attempt OpenLinker sent', async () => {
      const moved = await service.settleFromSource(RETURN_ID, {
        state: 'refunded',
        at: '2026-12-21T16:38:30.622Z',
      });

      expect(moved).toBe(1);
      expect(repository.settleRefundState).toHaveBeenCalledWith(
        RETURN_ID,
        [LINE_ID],
        'refunded',
        expect.arrayContaining(['not_refundable', 'pending', 'triggered', 'in_doubt'])
      );
      expect(lock.release).toHaveBeenCalled();
    });

    it('should never mark a refund OpenLinker sent as refused', async () => {
      await service.settleFromSource(RETURN_ID, {
        state: 'denied',
        at: '2026-12-21T16:43:40.746Z',
      });

      const fromStates = repository.settleRefundState.mock.calls[0][3] as string[];
      expect(fromStates).not.toContain('triggered');
      expect(fromStates).not.toContain('in_doubt');
      expect(fromStates).not.toContain('refunded');
    });

    it('should settle nothing as refunded without the channel instant', async () => {
      expect(await service.settleFromSource(RETURN_ID, { state: 'refunded', at: null })).toBe(0);
      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });
  });

  describe('settleChannelRefunds - the channel refunded on its own (#4624 E2)', () => {
    function lineOf(resolvedOrderLineId: string | null): ReturnLine {
      const base = buildLine();
      return Object.assign(Object.create(ReturnLine.prototype), base, {
        resolvedOrderLineId,
      }) as ReturnLine;
    }
    function returnWith(lines: ReturnLine[], declinedAt: Date | null = null): ReturnRecord {
      return Object.assign(Object.create(ReturnRecord.prototype), buildReturn(), {
        lines,
        declinedAt,
        // Opened before the refund, so the refund can be the one that answers it.
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
      }) as ReturnRecord;
    }

    it('should move the return lines the refund names by order line to refunded, from any state but refunded', async () => {
      const record = returnWith([lineOf('li-1')]);
      repository.listReturns = jest.fn().mockResolvedValue([record]);
      repository.findById = jest.fn().mockResolvedValue(record);

      const moved = await service.settleChannelRefunds(ORDER_ID, [
        {
          externalRefundId: 'rf-1',
          occurredAt: PROVIDER_INSTANT,
          lines: [{ sourceOrderLineId: 'li-1' }],
        },
      ]);

      expect(moved).toBe(1);
      expect(repository.settleRefundState).toHaveBeenCalledWith(
        RETURN_ID,
        [LINE_ID],
        'refunded',
        expect.arrayContaining(['not_refundable', 'pending', 'denied', 'triggered', 'in_doubt'])
      );
      expect(repository.settleRefundState.mock.calls[0][3]).not.toContain('refunded');
      expect(lock.release).toHaveBeenCalled();
    });

    it('should settle nothing without the channel instant or the order lines, never by amount', async () => {
      repository.listReturns = jest.fn();

      expect(
        await service.settleChannelRefunds(ORDER_ID, [
          { externalRefundId: 'rf-1', occurredAt: null, lines: [{ sourceOrderLineId: 'li-1' }] },
          { externalRefundId: 'rf-2', occurredAt: PROVIDER_INSTANT },
        ])
      ).toBe(0);
      expect(repository.listReturns).not.toHaveBeenCalled();
    });

    it('should leave a declined return and lines of other order lines alone', async () => {
      repository.listReturns = jest
        .fn()
        .mockResolvedValue([
          returnWith([lineOf('li-1')], new Date()),
          returnWith([lineOf('li-9')]),
        ]);
      repository.findById = jest.fn().mockResolvedValue(returnWith([lineOf('li-9')]));

      const moved = await service.settleChannelRefunds(ORDER_ID, [
        {
          externalRefundId: 'rf-1',
          occurredAt: PROVIDER_INSTANT,
          lines: [{ sourceOrderLineId: 'li-1' }],
        },
      ]);

      expect(moved).toBe(0);
      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });

    function returnOf(
      id: string,
      createdAt: Date,
      lines: Array<{ id: string; units: number; moneyState?: ReturnMoneyState }>
    ): ReturnRecord {
      const built = lines.map(
        (line, index) =>
          Object.assign(Object.create(ReturnLine.prototype), buildLine(line.moneyState), {
            id: line.id,
            returnId: id,
            lineIndex: index,
            resolvedOrderLineId: 'li-A',
            quantityAdvised: line.units,
            quantityReceived: line.units,
          }) as ReturnLine
      );
      return Object.assign(Object.create(ReturnRecord.prototype), buildReturn(), {
        id,
        createdAt,
        lines: built,
      }) as ReturnRecord;
    }

    function serve(records: ReturnRecord[]): void {
      repository.listReturns = jest.fn().mockResolvedValue(records);
      repository.findById = jest
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(records.find((r) => r.id === id) ?? null)
        );
    }

    // Made after R1 (12-01) opened and before R2 (12-10) did.
    const OLD_REFUND = {
      externalRefundId: 'wc-77',
      occurredAt: new Date('2026-12-05T00:00:00.000Z'),
      lines: [{ sourceOrderLineId: 'li-A', quantity: 1 }],
    };

    it('should not settle a later return when an old refund for an earlier return is replayed', async () => {
      // Order line A of 2: R1's unit was refunded in the shop, R2 opened later for the other.
      serve([
        returnOf('ol_return_R2', new Date('2026-12-10'), [{ id: 'r2-l', units: 1 }]),
        returnOf('ol_return_R1', new Date('2026-12-01'), [
          { id: 'r1-l', units: 1, moneyState: 'refunded' },
        ]),
      ]);

      const moved = await service.settleChannelRefunds(ORDER_ID, [OLD_REFUND]);

      expect(moved).toBe(0);
      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });

    it('should settle the return the refund was for when the refund is seen for the first time', async () => {
      serve([returnOf('ol_return_R1', new Date('2026-12-01'), [{ id: 'r1-l', units: 1 }])]);

      expect(await service.settleChannelRefunds(ORDER_ID, [OLD_REFUND])).toBe(1);
      expect(repository.settleRefundState).toHaveBeenCalledWith(
        'ol_return_R1',
        ['r1-l'],
        'refunded',
        expect.any(Array)
      );
    });

    it('should settle the later return when a second refund covers its unit', async () => {
      serve([
        returnOf('ol_return_R1', new Date('2026-12-01'), [
          { id: 'r1-l', units: 1, moneyState: 'refunded' },
        ]),
        returnOf('ol_return_R2', new Date('2026-12-10'), [{ id: 'r2-l', units: 1 }]),
      ]);

      const moved = await service.settleChannelRefunds(ORDER_ID, [
        OLD_REFUND,
        {
          ...OLD_REFUND,
          externalRefundId: 'wc-78',
          occurredAt: new Date('2026-12-11T00:00:00.000Z'),
        },
      ]);

      expect(moved).toBe(1);
      expect(repository.settleRefundState).toHaveBeenCalledTimes(1);
      expect(repository.settleRefundState).toHaveBeenCalledWith(
        'ol_return_R2',
        ['r2-l'],
        'refunded',
        expect.any(Array)
      );
    });

    it('should not settle a return when the only refund was made before the return opened', async () => {
      // An earlier partial cancellation refunded a unit of line A; R2 came later.
      serve([returnOf('ol_return_R2', new Date('2026-12-10'), [{ id: 'r2-l', units: 1 }])]);

      expect(await service.settleChannelRefunds(ORDER_ID, [OLD_REFUND])).toBe(0);
      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });

    it('should settle a return synced late when the source says it opened before the refund', async () => {
      const lateSynced = Object.assign(
        returnOf('ol_return_R2', new Date('2026-12-10'), [{ id: 'r2-l', units: 1 }]),
        { openedAt: new Date('2026-12-02') }
      );
      serve([lateSynced]);

      expect(await service.settleChannelRefunds(ORDER_ID, [OLD_REFUND])).toBe(1);
    });

    it('should not settle a 3-unit return line when the channel refunded 1 unit of it', async () => {
      serve([returnOf('ol_return_R1', new Date('2026-12-01'), [{ id: 'r1-l', units: 3 }])]);

      expect(await service.settleChannelRefunds(ORDER_ID, [OLD_REFUND])).toBe(0);
      expect(repository.settleRefundState).not.toHaveBeenCalled();
    });

    it('should still count a contended return so its refunded units are not handed to the next one', async () => {
      serve([
        returnOf('ol_return_R1', new Date('2026-12-01'), [{ id: 'r1-l', units: 1 }]),
        returnOf('ol_return_R2', new Date('2026-12-10'), [{ id: 'r2-l', units: 1 }]),
      ]);
      lock.acquire.mockResolvedValueOnce(null);

      expect(await service.settleChannelRefunds(ORDER_ID, [OLD_REFUND])).toBe(0);
      expect(repository.settleRefundState).not.toHaveBeenCalled();
      expect(lock.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('claimCommissionRefunds (#4624 E2)', () => {
    function withLines(lines: Array<Partial<ReturnLine>>): ReturnRecord {
      const built = lines.map(
        (patch) =>
          Object.assign(Object.create(ReturnLine.prototype), buildLine(), patch) as ReturnLine
      );
      return Object.assign(Object.create(ReturnRecord.prototype), buildReturn(), {
        lines: built,
      }) as ReturnRecord;
    }

    it('should claim each order-tied line once, keep going past a refusal, and record only real answers', async () => {
      const record = withLines([
        { id: 'a', resolvedOrderLineId: 'li-a', quantityReceived: 2 },
        { id: 'b', resolvedOrderLineId: 'li-b', quantityReceived: 0, quantityAdvised: 1 },
        { id: 'c', resolvedOrderLineId: null },
        {
          id: 'd',
          resolvedOrderLineId: 'li-d',
          commissionClaimedAt: new Date(),
          commissionClaimId: 'old',
        },
      ]);
      returns.assertAttributedForTrigger.mockResolvedValue(record);
      repository.findById = jest.fn().mockResolvedValue(record);
      repository.recordCommissionClaim = jest.fn().mockResolvedValue(undefined);
      const claimCommissionRefund = jest
        .fn()
        .mockResolvedValueOnce({
          outcome: 'filed',
          claimId: 'cl-a',
          status: 'IN_PROGRESS',
          message: null,
        })
        .mockResolvedValueOnce({
          outcome: 'refused',
          claimId: null,
          status: null,
          message: 'Termin minął',
        });
      integrations.getCapabilityAdapter = jest.fn().mockResolvedValue({ claimCommissionRefund });

      const result = await service.claimCommissionRefunds(RETURN_ID);

      expect(result.supported).toBe(true);
      expect(result.lines.map((l) => l.outcome)).toEqual([
        'filed',
        'refused',
        'no-order-line',
        'claimed-before',
      ]);
      expect(claimCommissionRefund).toHaveBeenNthCalledWith(1, {
        externalOrderId: 'ext-order-1',
        sourceOrderLineId: 'li-a',
        quantity: 2,
      });
      expect(claimCommissionRefund).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ quantity: 1 })
      );
      expect(repository.recordCommissionClaim).toHaveBeenCalledTimes(1);
      expect(repository.recordCommissionClaim).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ claimId: 'cl-a' })
      );
    });

    it('should report a line with no answer as unknown and not record it, so a retry asks again', async () => {
      const record = withLines([{ id: 'a', resolvedOrderLineId: 'li-a' }]);
      returns.assertAttributedForTrigger.mockResolvedValue(record);
      repository.findById = jest.fn().mockResolvedValue(record);
      repository.recordCommissionClaim = jest.fn();
      integrations.getCapabilityAdapter = jest.fn().mockResolvedValue({
        claimCommissionRefund: jest
          .fn()
          .mockRejectedValue(new Error('HTTP 503 https://api.allegro.pl.allegrosandbox.pl/x')),
      });

      const result = await service.claimCommissionRefunds(RETURN_ID);

      expect(result.lines[0]?.outcome).toBe('unknown');
      expect(result.lines[0]?.message).not.toContain('allegrosandbox');
      expect(repository.recordCommissionClaim).not.toHaveBeenCalled();
      expect(lock.release).toHaveBeenCalled();
    });

    it('should send nothing when the channel takes no commission claims', async () => {
      returns.assertAttributedForTrigger.mockResolvedValue(buildReturn());

      expect(await service.claimCommissionRefunds(RETURN_ID)).toEqual({
        supported: false,
        lines: [],
      });
      expect(lock.acquire).not.toHaveBeenCalled();
    });
  });
});
