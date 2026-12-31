/**
 * Price Change Apply Handler tests (#3144, ADR-072)
 *
 * The handler is a thin shell (#3161 review) — payload parsing, delegation to
 * `IPriceChangeApplyService`, and wrapping a thrown error into
 * `SyncJobExecutionError`. All orchestration behavior (capability selection,
 * episode resolution, auto-applied-log semantics, business-failure
 * classification, …) is covered by
 * `libs/core/src/listings/application/services/__tests__/price-change-apply.service.spec.ts`.
 *
 * @module apps/worker/src/sync/handlers/__tests__
 */
import { SyncJobExecutionError } from '@openlinker/core/sync';
import { PriceChangeApplyHandler } from '../price-change-apply.handler';

interface FakeSyncJob {
  id: string;
  jobType: string;
  connectionId: string;
  payload: Record<string, unknown>;
}

function buildJob(payload: Record<string, unknown>): FakeSyncJob {
  return {
    id: 'job-1',
    jobType: 'pricing.propagateToMarketplaces',
    connectionId: 'dest-1',
    payload,
  };
}

function runHandler(
  handler: PriceChangeApplyHandler,
  payload: Record<string, unknown>
): ReturnType<PriceChangeApplyHandler['execute']> {
  return handler.execute(buildJob(payload) as never);
}

describe('PriceChangeApplyHandler', () => {
  let priceChangeApply: {
    applyPriceChange: jest.Mock;
    applyPriceChanges: jest.Mock;
    supportsBatchedApply: jest.Mock;
  };
  let jobRepository: Record<string, jest.Mock>;
  let handler: PriceChangeApplyHandler;

  const validPayload = {
    productVariantId: 'ol_variant_1',
    destinationConnectionId: 'dest-1',
    sourceConnectionId: 'src-1',
    amount: 399,
    currency: 'PLN',
    automatic: true,
  };

  beforeEach(() => {
    priceChangeApply = {
      applyPriceChange: jest.fn().mockResolvedValue({ outcome: 'ok' }),
      applyPriceChanges: jest.fn(),
      supportsBatchedApply: jest.fn().mockResolvedValue(false),
    };
    jobRepository = {
      claimQueuedPeers: jest.fn().mockResolvedValue([]),
      markSucceeded: jest.fn().mockResolvedValue(undefined),
      markFailed: jest.fn().mockResolvedValue(undefined),
      markDead: jest.fn().mockResolvedValue(undefined),
      requeueWithoutPenalty: jest.fn().mockResolvedValue(undefined),
      heartbeat: jest.fn().mockResolvedValue(undefined),
    };
    const retryClassifiers = {
      isNonRetryable: jest.fn().mockReturnValue(false),
      resolveRetryDeferral: jest.fn().mockReturnValue(null),
    };
    handler = new PriceChangeApplyHandler(
      priceChangeApply as never,
      jobRepository as never,
      retryClassifiers as never
    );
  });

  it('delegates to IPriceChangeApplyService with the parsed payload', async () => {
    const result = await runHandler(handler, validPayload);

    expect(result).toEqual({ outcome: 'ok' });
    expect(priceChangeApply.applyPriceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        productVariantId: 'ol_variant_1',
        destinationConnectionId: 'dest-1',
        sourceConnectionId: 'src-1',
        amount: 399,
        currency: 'PLN',
        automatic: true,
      })
    );
  });

  it('passes through a business_failure outcome without throwing', async () => {
    priceChangeApply.applyPriceChange.mockResolvedValue({
      outcome: 'business_failure',
      reason: 'blocked',
    });

    const result = await runHandler(handler, validPayload);

    expect(result).toEqual({ outcome: 'business_failure' });
  });

  it('wraps a thrown error in SyncJobExecutionError, preserving it as cause', async () => {
    const cause = new Error('rate limited');
    priceChangeApply.applyPriceChange.mockRejectedValue(cause);

    await expect(runHandler(handler, validPayload)).rejects.toBeInstanceOf(SyncJobExecutionError);
    try {
      await runHandler(handler, validPayload);
      fail('expected a throw');
    } catch (error) {
      expect((error as SyncJobExecutionError).cause).toBe(cause);
    }
  });

  it('threads episodeId / claimedAt / manualPriceOverride / resolvedByUserId / batchId through when present', async () => {
    await runHandler(handler, {
      ...validPayload,
      automatic: false,
      episodeId: 'ep-1',
      claimedAt: '2026-12-01T10:00:00.000Z',
      manualPriceOverride: true,
      resolvedByUserId: 'user-1',
      batchId: 'batch-1',
    });

    expect(priceChangeApply.applyPriceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeId: 'ep-1',
        claimedAt: '2026-12-01T10:00:00.000Z',
        manualPriceOverride: true,
        resolvedByUserId: 'user-1',
        batchId: 'batch-1',
      })
    );
  });

  it('throws for a missing required payload field', async () => {
    await expect(runHandler(handler, {})).rejects.toBeInstanceOf(SyncJobExecutionError);
    expect(priceChangeApply.applyPriceChange).not.toHaveBeenCalled();
  });

  it('throws for a non-finite amount', async () => {
    await expect(
      runHandler(handler, { ...validPayload, amount: Number.NaN })
    ).rejects.toBeInstanceOf(SyncJobExecutionError);
  });

  describe('drain-claim batching (#4764)', () => {
    function lockedJob(id: string, createdAt: number, payload: Record<string, unknown>): never {
      return {
        id,
        jobType: 'pricing.propagateToMarketplaces',
        connectionId: 'dest-1',
        lockedBy: 'worker-1',
        attempts: 0,
        maxAttempts: 10,
        createdAt: new Date(createdAt),
        payload,
      } as never;
    }

    it('should run alone when the destination writes no batch', async () => {
      const result = await handler.execute(lockedJob('job-1', 1, validPayload));

      expect(result).toEqual({ outcome: 'ok' });
      expect(priceChangeApply.supportsBatchedApply).toHaveBeenCalledWith('dest-1');
      expect(jobRepository.claimQueuedPeers).not.toHaveBeenCalled();
      expect(priceChangeApply.applyPriceChanges).not.toHaveBeenCalled();
    });

    it('should send the claimed price changes in one call, oldest first, and settle each one', async () => {
      priceChangeApply.supportsBatchedApply.mockResolvedValue(true);
      jobRepository.claimQueuedPeers.mockResolvedValue([
        lockedJob('peer-new', 3, {
          ...validPayload,
          productVariantId: 'v-new',
          episodeId: 'ep-new',
        }),
        lockedJob('peer-old', 0, {
          ...validPayload,
          productVariantId: 'v-old',
          episodeId: 'ep-old',
        }),
        lockedJob('peer-bad', 2, { currency: 'PLN' }),
      ]);
      priceChangeApply.applyPriceChanges.mockImplementation(
        (inputs: Array<{ productVariantId: string }>) =>
          Promise.resolve(
            inputs.map(({ productVariantId }) =>
              productVariantId === 'v-new'
                ? { outcome: 'error', error: new Error('InPost did not answer') }
                : productVariantId === 'v-old'
                  ? { outcome: 'business_failure', reason: 'frozen' }
                  : { outcome: 'ok' }
            )
          )
      );

      const result = await handler.execute(lockedJob('job-1', 1, validPayload));

      expect(result).toEqual({ outcome: 'ok' });
      expect(jobRepository.claimQueuedPeers).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'pricing.propagateToMarketplaces',
          connectionId: 'dest-1',
          limit: 49,
        })
      );
      const [[inputs]] = priceChangeApply.applyPriceChanges.mock.calls as Array<
        [Array<{ productVariantId: string }>]
      >;
      expect(inputs.map(({ productVariantId }) => productVariantId)).toEqual([
        'v-old',
        'ol_variant_1',
        'v-new',
      ]);
      expect(jobRepository.markSucceeded).toHaveBeenCalledWith('peer-old', 'business_failure');
      expect(jobRepository.markFailed).toHaveBeenCalledWith(
        'peer-new',
        'Price propagation failed: InPost did not answer',
        expect.any(Date),
        expect.any(Number)
      );
      // An invalid payload takes the retry ladder, as it would alone.
      expect(jobRepository.markFailed).toHaveBeenCalledWith(
        'peer-bad',
        expect.any(String),
        expect.any(Date),
        undefined
      );
      expect(priceChangeApply.applyPriceChange).not.toHaveBeenCalled();
    });

    it("should throw this job's own error with its cause", async () => {
      priceChangeApply.supportsBatchedApply.mockResolvedValue(true);
      jobRepository.claimQueuedPeers.mockResolvedValue([lockedJob('peer-1', 2, validPayload)]);
      const cause = new Error('rate limited');
      priceChangeApply.applyPriceChanges.mockResolvedValue([
        { outcome: 'error', error: cause },
        { outcome: 'ok' },
      ]);

      const error = (await handler
        .execute(lockedJob('job-1', 1, validPayload))
        .catch((e: unknown) => e)) as SyncJobExecutionError;

      expect(error).toBeInstanceOf(SyncJobExecutionError);
      expect(error.cause).toBe(cause);
      expect(jobRepository.markSucceeded).toHaveBeenCalledWith('peer-1', 'ok');
    });

    it('should hand the peers back when the batch fails as a whole', async () => {
      priceChangeApply.supportsBatchedApply.mockResolvedValue(true);
      jobRepository.claimQueuedPeers.mockResolvedValue([lockedJob('peer-1', 2, validPayload)]);
      priceChangeApply.applyPriceChanges.mockRejectedValue(new Error('database gone'));

      await expect(handler.execute(lockedJob('job-1', 1, validPayload))).rejects.toBeInstanceOf(
        SyncJobExecutionError
      );
      expect(jobRepository.requeueWithoutPenalty).toHaveBeenCalledWith(
        'peer-1',
        expect.any(String),
        expect.any(Date)
      );
    });

    it('should run alone when the drain is switched off', async () => {
      process.env.OL_PRICE_APPLY_DRAIN_BATCH_SIZE = '1';
      try {
        await handler.execute(lockedJob('job-1', 1, validPayload));
      } finally {
        delete process.env.OL_PRICE_APPLY_DRAIN_BATCH_SIZE;
      }
      expect(priceChangeApply.supportsBatchedApply).not.toHaveBeenCalled();
      expect(priceChangeApply.applyPriceChange).toHaveBeenCalled();
    });
  });
});
