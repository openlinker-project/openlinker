/**
 * Price Changes Service tests (#3145, ADR-072)
 *
 * @module libs/core/src/listings/application/services/__tests__
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import { PriceChangesService } from '../price-changes.service';
import { PriceChangeEpisode } from '../../../domain/entities/price-change-episode.entity';
import { PriceChangeEpisodeNotFoundException } from '../../../domain/exceptions/price-change-episode-not-found.exception';
import { PriceChangeEpisodeAlreadyResolvedException } from '../../../domain/exceptions/price-change-episode-already-resolved.exception';
import { PriceChangeEpisodeStaleException } from '../../../domain/exceptions/price-change-episode-stale.exception';
import { PriceChangeEpisodeBlockedException } from '../../../domain/exceptions/price-change-episode-blocked.exception';
import { PriceChangeEpisodeInFlightException } from '../../../domain/exceptions/price-change-episode-in-flight.exception';

const DEST_ID = 'dest-1';
const SRC_ID = 'src-1';
/** Matches `buildEpisode()`'s default `detectedAt` — a valid `expectedVersion` for the happy path. */
const VALID_VERSION = '2026-09-10T10:00:00.000Z';

function buildConnection(config: Record<string, unknown> = {}): Connection {
  return new Connection(
    DEST_ID,
    'allegro',
    'Allegro — PL',
    'active',
    config,
    'ref',
    new Date(),
    new Date(),
    undefined,
    []
  );
}

function buildEpisode(overrides: Partial<PriceChangeEpisode> = {}): PriceChangeEpisode {
  const base = {
    id: 'ep-1',
    productVariantId: 'ol_variant_1',
    destinationConnectionId: DEST_ID,
    sourceConnectionId: SRC_ID,
    sourceCurrency: 'PLN',
    sourceOldAmount: 350,
    sourceNewAmount: 327,
    computedOldAmount: 427,
    computedNewAmount: 399,
    manualPriceOverride: null,
    manualPriceOverrideSetAt: null,
    blockReason: null as string | null,
    detectedAt: new Date('2026-09-10T10:00:00.000Z'),
    refreshedAt: null,
    resolvedAt: null,
    resolution: null,
    resolvedByUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    claimedAt: null,
    cause: null,
    ...overrides,
  };
  return new PriceChangeEpisode(
    base.id,
    base.productVariantId,
    base.destinationConnectionId,
    base.sourceConnectionId,
    base.sourceCurrency,
    base.sourceOldAmount,
    base.sourceNewAmount,
    base.computedOldAmount,
    base.computedNewAmount,
    base.manualPriceOverride,
    base.manualPriceOverrideSetAt,
    base.blockReason as never,
    base.detectedAt,
    base.refreshedAt,
    base.resolvedAt,
    base.resolution,
    base.resolvedByUserId,
    base.createdAt,
    base.updatedAt,
    base.claimedAt,
    base.cause
  );
}

function buildBatch(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'batch-1',
    connectionId: DEST_ID,
    initiatedBy: 'user-1',
    status: 'pending',
    totalCount: 0,
    succeededCount: 0,
    failedCount: 0,
    sharedConfig: { kind: 'price-change' },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

import { PriceChangeOverrideOutOfRangeException } from '../../../domain/exceptions/price-change-override-out-of-range.exception';

describe('PriceChangesService', () => {
  let episodes: {
    findById: jest.Mock;
    findByIds: jest.Mock;
    findOpenAll: jest.Mock;
    findOpenForConnection: jest.Mock;
    countOpen: jest.Mock;
    resolve: jest.Mock;
    reopenIgnored: jest.Mock;
    acknowledgeRefresh: jest.Mock;
    claimForResolution: jest.Mock;
    releaseClaim: jest.Mock;
    updateBlockReason: jest.Mock;
  };
  let autoAppliedLog: { findRecent: jest.Mock };
  let bulkBatches: {
    create: jest.Mock;
    updateStatus: jest.Mock;
    updateTotalCount: jest.Mock;
  };
  let connections: { get: jest.Mock; list: jest.Mock; update: jest.Mock };
  let productsService: { getVariantsByIds: jest.Mock; getProductsByIds: jest.Mock };
  let jobEnqueue: { enqueueJob: jest.Mock };
  let destinationCurrencyResolution: { resolveForConnection: jest.Mock };
  let service: PriceChangesService;

  beforeEach(() => {
    episodes = {
      findById: jest.fn().mockResolvedValue(buildEpisode()),
      findByIds: jest.fn().mockImplementation((ids: string[]) =>
        Promise.resolve(ids.map((id) => buildEpisode({ id })))
      ),
      findOpenAll: jest.fn().mockResolvedValue([]),
      findOpenForConnection: jest.fn().mockResolvedValue([]),
      countOpen: jest.fn().mockResolvedValue(0),
      resolve: jest.fn().mockResolvedValue(true),
      reopenIgnored: jest.fn().mockResolvedValue(true),
      acknowledgeRefresh: jest.fn().mockResolvedValue(buildEpisode({ refreshedAt: null })),
      claimForResolution: jest.fn().mockResolvedValue('claimed'),
      updateBlockReason: jest.fn().mockResolvedValue(undefined),
      releaseClaim: jest.fn().mockResolvedValue(undefined),
    };
    autoAppliedLog = { findRecent: jest.fn().mockResolvedValue([]) };
    bulkBatches = {
      create: jest.fn().mockResolvedValue(buildBatch()),
      updateStatus: jest.fn().mockImplementation((id: string, status: string) =>
        Promise.resolve(buildBatch({ id, status }))
      ),
      updateTotalCount: jest.fn().mockImplementation((id: string, totalCount: number) =>
        Promise.resolve(buildBatch({ id, totalCount }))
      ),
    };
    connections = {
      get: jest.fn().mockResolvedValue(buildConnection()),
      list: jest.fn().mockResolvedValue([buildConnection()]),
      update: jest.fn().mockResolvedValue(undefined),
    };
    productsService = {
      getVariantsByIds: jest.fn().mockResolvedValue([]),
      getProductsByIds: jest.fn().mockResolvedValue([]),
    };
    jobEnqueue = { enqueueJob: jest.fn().mockResolvedValue({ jobId: 'job-1', isExisting: false }) };
    // Defaults to `null` — no adapter-declared value — so every existing
    // test relying on the `config.currency` fallback (or on `null` when
    // unset) is unaffected; tests exercising the adapter-declared
    // resolution path override this per-case (#3203).
    destinationCurrencyResolution = { resolveForConnection: jest.fn().mockResolvedValue(null) };

    service = new PriceChangesService(
      episodes as never,
      autoAppliedLog as never,
      bulkBatches as never,
      connections as never,
      productsService as never,
      jobEnqueue as never,
      destinationCurrencyResolution as never
    );
  });

  describe('accept', () => {
    it('enqueues the apply job with the computed amount', async () => {
      await service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION });

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'pricing.propagateToMarketplaces',
          connectionId: DEST_ID,
          payload: expect.objectContaining({
            amount: 399,
            episodeId: 'ep-1',
            manualPriceOverride: false,
            resolvedByUserId: 'user-1',
          }),
        })
      );
    });

    it('should enqueue the apply job when the operator accepts a tax-basis correction (ADR-077)', async () => {
      // The correction is withheld from AUTOMATIC apply only; it never blocks a
      // manual decision.
      episodes.findById.mockResolvedValue(buildEpisode({ cause: 'tax-basis-correction' }));

      await service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION });

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'pricing.propagateToMarketplaces',
          payload: expect.objectContaining({ amount: 399, episodeId: 'ep-1' }),
        })
      );
    });

    it('claims exclusive resolution rights before enqueueing (#3162 re-review, IMPORTANT)', async () => {
      await service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION });

      expect(episodes.claimForResolution).toHaveBeenCalledWith('ep-1', expect.any(Date));
      // The claim call happens BEFORE the enqueue — asserted via call order.
      const claimOrder = episodes.claimForResolution.mock.invocationCallOrder[0];
      const enqueueOrder = jobEnqueue.enqueueJob.mock.invocationCallOrder[0];
      expect(claimOrder).toBeLessThan(enqueueOrder);
    });

    it('keys the idempotency on the episode id + claim generation, never the raw amount or a wall-clock bucket', async () => {
      const claimedAt = new Date('2026-09-10T11:00:00.000Z');
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(claimedAt);
      try {
        await service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION });

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({
            idempotencyKey: `pricing:episode:ep-1:single:${claimedAt.getTime()}`,
          })
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('should send the claim with the job, so a job from an older claim can be told apart', async () => {
      await service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION });
      const claimedAt = (episodes.claimForResolution.mock.calls[0] as [string, Date])[1];
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ claimedAt: claimedAt.toISOString() }) as unknown,
        })
      );
    });

    it('refuses with PriceChangeEpisodeInFlightException when a peer already holds the claim', async () => {
      episodes.claimForResolution.mockResolvedValue('in-flight');

      await expect(
        service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION })
      ).rejects.toBeInstanceOf(PriceChangeEpisodeInFlightException);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('releases the claim when the enqueue itself fails, so a retry is not permanently blocked', async () => {
      jobEnqueue.enqueueJob.mockRejectedValue(new Error('stream unavailable'));

      await expect(
        service.accept('ep-1', { resolvedByUserId: 'user-1', expectedVersion: VALID_VERSION })
      ).rejects.toThrow('stream unavailable');

      expect(episodes.releaseClaim).toHaveBeenCalledWith('ep-1');
    });

    it('never writes Connection.config itself — reports the opt-in pair instead', async () => {
      const result = await service.accept('ep-1', {
        resolvedByUserId: 'user-1',
        optInAutomatic: true,
        expectedVersion: VALID_VERSION,
      });

      expect(connections.update).not.toHaveBeenCalled();
      expect(result).toEqual({
        optInPair: { destinationConnectionId: DEST_ID, sourceConnectionId: SRC_ID },
      });
    });

    it('reports no opt-in pair when optInAutomatic was not requested', async () => {
      const result = await service.accept('ep-1', {
        resolvedByUserId: 'user-1',
        expectedVersion: VALID_VERSION,
      });
      expect(result).toEqual({});
    });

    it('throws NotFound for an unknown episode', async () => {
      episodes.findById.mockResolvedValue(null);
      await expect(
        service.accept('missing', { resolvedByUserId: 'u', expectedVersion: VALID_VERSION })
      ).rejects.toBeInstanceOf(PriceChangeEpisodeNotFoundException);
    });

    it('throws AlreadyResolved for a resolved episode', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ resolvedAt: new Date() }));
      await expect(
        service.accept('ep-1', { resolvedByUserId: 'u', expectedVersion: VALID_VERSION })
      ).rejects.toBeInstanceOf(PriceChangeEpisodeAlreadyResolvedException);
    });

    it('throws Blocked for a blocked episode', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ blockReason: 'currency-mismatch' }));
      await expect(
        service.accept('ep-1', { resolvedByUserId: 'u', expectedVersion: VALID_VERSION })
      ).rejects.toBeInstanceOf(PriceChangeEpisodeBlockedException);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('rejects a stale expectedVersion rather than silently applying it', async () => {
      const episode = buildEpisode();
      episodes.findById.mockResolvedValue(episode);

      await expect(
        service.accept('ep-1', { resolvedByUserId: 'u', expectedVersion: '2020-01-01T00:00:00.000Z' })
      ).rejects.toBeInstanceOf(PriceChangeEpisodeStaleException);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      expect(episodes.claimForResolution).not.toHaveBeenCalled();
    });

    it('accepts a matching expectedVersion', async () => {
      const episode = buildEpisode();
      episodes.findById.mockResolvedValue(episode);

      await service.accept('ep-1', {
        resolvedByUserId: 'u',
        expectedVersion: episode.detectedAt.toISOString(),
      });
      expect(jobEnqueue.enqueueJob).toHaveBeenCalled();
    });
  });

  describe('currency block re-decided (#3152)', () => {
    it('should publish and clear the stored block when the currency has been set since', async () => {
      episodes.findById.mockResolvedValue(
        buildEpisode({ blockReason: 'destination-currency-unknown' })
      );
      connections.list.mockResolvedValue([buildConnection({ currency: 'PLN' })]);
      await service.accept('ep-1', { expectedVersion: VALID_VERSION, resolvedByUserId: 'user-1' });
      expect(episodes.updateBlockReason).toHaveBeenCalledWith('ep-1', null);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalled();
    });

    it('should still refuse when the currency set since does not match the shop', async () => {
      episodes.findById.mockResolvedValue(
        buildEpisode({ blockReason: 'destination-currency-unknown' })
      );
      connections.list.mockResolvedValue([buildConnection({ currency: 'EUR' })]);
      await expect(
        service.accept('ep-1', { expectedVersion: VALID_VERSION, resolvedByUserId: 'user-1' })
      ).rejects.toMatchObject({ blockReason: 'currency-mismatch' });
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });
  });

  describe('edit', () => {
    it('enqueues the manual override amount', async () => {
      await service.edit('ep-1', { manualPriceOverride: 420, resolvedByUserId: 'user-1' });

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ amount: 420, manualPriceOverride: true }),
        })
      );
    });

    it('still claims exclusive resolution rights, even without an expectedVersion (it is optional here, not un-guarded)', async () => {
      await service.edit('ep-1', { manualPriceOverride: 420, resolvedByUserId: 'user-1' });
      expect(episodes.claimForResolution).toHaveBeenCalledWith('ep-1', expect.any(Date));
    });

    describe('disproportionate override (#3222)', () => {
      it('refuses a 100x override, enqueues nothing, and releases the claim', async () => {
        // The computed price is 399; the form warns at ±30% and publishes
        // anyway, and curl/MCP never see the form at all.
        await expect(
          service.edit('ep-1', { manualPriceOverride: 39_900, resolvedByUserId: 'user-1' })
        ).rejects.toThrow(PriceChangeOverrideOutOfRangeException);

        // The point of the refusal: nothing reaches the marketplace.
        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
        // And the episode is not left claimed by an edit that never happened.
        expect(episodes.releaseClaim).toHaveBeenCalledWith('ep-1');
      });

      it('carries the bound it crossed, so the operator is told the limit rather than just "no"', async () => {
        let error: PriceChangeOverrideOutOfRangeException | null = null;
        try {
          await service.edit('ep-1', { manualPriceOverride: 39_900, resolvedByUserId: 'user-1' });
        } catch (thrown) {
          error = thrown as PriceChangeOverrideOutOfRangeException;
        }
        if (error === null) throw new Error('expected the override to be refused');

        expect(error.outcome).toBe('too-high');
        expect(error.limit).toBe(3990);
        expect(error.computedAmount).toBe(399);
      });

      it('lets a large but plausible correction through', async () => {
        await service.edit('ep-1', { manualPriceOverride: 1197, resolvedByUserId: 'user-1' });
        expect(jobEnqueue.enqueueJob).toHaveBeenCalled();
      });
    });
  });

  describe('ignore / unresolve / refresh', () => {
    it('resolves the episode as ignored', async () => {
      await service.ignore('ep-1', 'user-1');
      expect(episodes.resolve).toHaveBeenCalledWith('ep-1', 'ignored', 'user-1', null, expect.any(Date));
    });

    it('should refuse to ignore when the accepted price is already being published', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ claimedAt: new Date() }));
      await expect(service.ignore('ep-1', 'user-1')).rejects.toBeInstanceOf(
        PriceChangeEpisodeInFlightException
      );
      expect(episodes.resolve).not.toHaveBeenCalled();
    });

    it('should refuse to ignore when an accept wins the race after the read', async () => {
      episodes.claimForResolution.mockResolvedValue('in-flight');
      await expect(service.ignore('ep-1', 'user-1')).rejects.toBeInstanceOf(
        PriceChangeEpisodeInFlightException
      );
      expect(episodes.resolve).not.toHaveBeenCalled();
    });

    it('should let the operator ignore a row whose publish job died days ago', async () => {
      episodes.findById.mockResolvedValue(
        buildEpisode({ claimedAt: new Date(Date.now() - 72 * 60 * 60 * 1000) })
      );
      await service.ignore('ep-1', 'user-1');
      expect(episodes.claimForResolution).toHaveBeenCalledWith('ep-1', expect.any(Date));
      expect(episodes.resolve).toHaveBeenCalled();
    });

    it('re-opens an ignored episode', async () => {
      await service.unresolve('ep-1');
      expect(episodes.reopenIgnored).toHaveBeenCalledWith('ep-1');
    });

    it('throws NotFound when unresolve targets an unknown episode', async () => {
      episodes.reopenIgnored.mockResolvedValue(false);
      episodes.findById.mockResolvedValue(null);
      await expect(service.unresolve('missing')).rejects.toBeInstanceOf(
        PriceChangeEpisodeNotFoundException
      );
    });

    it('propagates PriceChangeEpisodeSupersededError from reopenIgnored unchanged', async () => {
      class FakeSupersededError extends Error {}
      episodes.reopenIgnored.mockRejectedValue(new FakeSupersededError('superseded'));
      await expect(service.unresolve('ep-1')).rejects.toBeInstanceOf(FakeSupersededError);
    });

    it('clears the refreshedAt marker via acknowledgeRefresh and returns the current row', async () => {
      episodes.acknowledgeRefresh.mockResolvedValue(buildEpisode({ refreshedAt: null }));
      const item = await service.refresh('ep-1');
      expect(episodes.acknowledgeRefresh).toHaveBeenCalledWith('ep-1');
      expect(item.needsRefresh).toBe(false);
    });

    it('throws NotFound when refresh targets an unknown episode', async () => {
      episodes.acknowledgeRefresh.mockResolvedValue(null);
      episodes.findById.mockResolvedValue(null);
      await expect(service.refresh('missing')).rejects.toBeInstanceOf(
        PriceChangeEpisodeNotFoundException
      );
    });

    it('throws AlreadyResolved when refresh targets a resolved episode', async () => {
      episodes.acknowledgeRefresh.mockResolvedValue(null);
      episodes.findById.mockResolvedValue(buildEpisode({ resolvedAt: new Date() }));
      await expect(service.refresh('ep-1')).rejects.toBeInstanceOf(
        PriceChangeEpisodeAlreadyResolvedException
      );
    });
  });

  describe('bulkAccept', () => {
    it('creates one batch, enqueues one job per item carrying the batchId, and reaches running', async () => {
      const result = await service.bulkAccept(
        [
          { id: 'ep-1', expectedVersion: VALID_VERSION },
          { id: 'ep-2', expectedVersion: VALID_VERSION },
        ],
        'user-1'
      );

      expect(episodes.findByIds).toHaveBeenCalledWith(['ep-1', 'ep-2']);
      expect(result.batchId).toBe('batch-1');
      expect(result.totalCount).toBe(2);
      expect(bulkBatches.create).toHaveBeenCalledWith(
        expect.objectContaining({ totalCount: 2, initiatedBy: 'user-1' })
      );
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(2);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ batchId: 'batch-1' }) })
      );
      // Each item is claimed before it is enqueued (#3162 re-review, IMPORTANT).
      expect(episodes.claimForResolution).toHaveBeenCalledTimes(2);
      // #3162 review — the batch previously never left `pending`.
      expect(bulkBatches.updateStatus).toHaveBeenCalledWith('batch-1', 'running');
    });

    it('deduplicates opt-in pairs across items and reports them rather than writing config itself', async () => {
      episodes.findByIds.mockResolvedValue([
        buildEpisode({ id: 'ep-1' }),
        buildEpisode({ id: 'ep-2' }),
      ]);

      const result = await service.bulkAccept(
        [
          { id: 'ep-1', optInAutomatic: true, expectedVersion: VALID_VERSION },
          { id: 'ep-2', optInAutomatic: true, expectedVersion: VALID_VERSION },
        ],
        'user-1'
      );

      expect(connections.update).not.toHaveBeenCalled();
      expect(result.optInPairs).toEqual([
        { destinationConnectionId: DEST_ID, sourceConnectionId: SRC_ID },
      ]);
    });

    it('applies the staleness guard per item, mirroring the single-accept path', async () => {
      episodes.findByIds.mockResolvedValue([buildEpisode({ id: 'ep-1' })]);

      await expect(
        service.bulkAccept(
          [{ id: 'ep-1', expectedVersion: '2020-01-01T00:00:00.000Z' }],
          'user-1'
        )
      ).rejects.toBeInstanceOf(PriceChangeEpisodeStaleException);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      expect(episodes.claimForResolution).not.toHaveBeenCalled();
    });

    it('throws NotFound for an id absent from the batched read', async () => {
      episodes.findByIds.mockResolvedValue([]);
      await expect(
        service.bulkAccept([{ id: 'missing', expectedVersion: VALID_VERSION }], 'user-1')
      ).rejects.toBeInstanceOf(PriceChangeEpisodeNotFoundException);
    });

    it('releases every claim already taken when a LATER item in the validation pass fails', async () => {
      episodes.findByIds.mockResolvedValue([
        buildEpisode({ id: 'ep-1' }),
        buildEpisode({ id: 'ep-2', resolvedAt: new Date() }),
      ]);

      await expect(
        service.bulkAccept(
          [
            { id: 'ep-1', expectedVersion: VALID_VERSION },
            { id: 'ep-2', expectedVersion: VALID_VERSION },
          ],
          'user-1'
        )
      ).rejects.toBeInstanceOf(PriceChangeEpisodeAlreadyResolvedException);

      // ep-1 was claimed before ep-2 was found to be already resolved — its
      // claim must be released, or it would be permanently stuck in-flight.
      expect(episodes.claimForResolution).toHaveBeenCalledWith('ep-1', expect.any(Date));
      expect(episodes.releaseClaim).toHaveBeenCalledWith('ep-1');
    });

    it('refuses an item another caller already claimed as in-flight, never silently double-enqueueing', async () => {
      episodes.findByIds.mockResolvedValue([buildEpisode({ id: 'ep-1' })]);
      episodes.claimForResolution.mockResolvedValue('in-flight');

      await expect(
        service.bulkAccept([{ id: 'ep-1', expectedVersion: VALID_VERSION }], 'user-1')
      ).rejects.toBeInstanceOf(PriceChangeEpisodeInFlightException);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('reconciles totalCount and derives a terminal status on a mid-fan-out enqueue failure', async () => {
      episodes.findByIds.mockResolvedValue([
        buildEpisode({ id: 'ep-1' }),
        buildEpisode({ id: 'ep-2' }),
      ]);
      jobEnqueue.enqueueJob
        .mockResolvedValueOnce({ jobId: 'job-1', isExisting: false })
        .mockRejectedValueOnce(new Error('stream unavailable'));

      await expect(
        service.bulkAccept(
          [
            { id: 'ep-1', expectedVersion: VALID_VERSION },
            { id: 'ep-2', expectedVersion: VALID_VERSION },
          ],
          'user-1'
        )
      ).rejects.toThrow('stream unavailable');

      expect(bulkBatches.updateTotalCount).toHaveBeenCalledWith('batch-1', 1);
      // Both counters at 0 with totalCount reconciled to 1 means not yet
      // finished, so the reconcile path advances to 'running' rather than a
      // terminal status — the #737 counter gate finishes it later.
      expect(bulkBatches.updateStatus).toHaveBeenCalledWith('batch-1', 'running');
      // ep-1's job DID reach the stream — it stays claimed for the worker to
      // resolve. ep-2 never reached the stream and must be released.
      expect(episodes.releaseClaim).toHaveBeenCalledWith('ep-2');
      expect(episodes.releaseClaim).not.toHaveBeenCalledWith('ep-1');
    });

    it('flips the batch straight to failed when nothing reached the stream', async () => {
      episodes.findByIds.mockResolvedValue([buildEpisode({ id: 'ep-1' })]);
      jobEnqueue.enqueueJob.mockRejectedValue(new Error('stream unavailable'));

      await expect(
        service.bulkAccept([{ id: 'ep-1', expectedVersion: VALID_VERSION }], 'user-1')
      ).rejects.toThrow('stream unavailable');

      expect(bulkBatches.updateTotalCount).not.toHaveBeenCalled();
      expect(bulkBatches.updateStatus).toHaveBeenCalledWith('batch-1', 'failed');
      expect(episodes.releaseClaim).toHaveBeenCalledWith('ep-1');
    });
  });

  describe('listOpen', () => {
    it('excludes stale variants and reports hiddenStaleCount + total', async () => {
      episodes.findOpenAll.mockResolvedValue([
        buildEpisode({ id: 'ep-1', productVariantId: 'v1' }),
        buildEpisode({ id: 'ep-2', productVariantId: 'v2' }),
      ]);
      episodes.countOpen.mockResolvedValue(2);
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v1', productId: 'p1', sku: 'sku-1', attributes: null, isStale: false },
        { id: 'v2', productId: 'p1', sku: 'sku-2', attributes: null, isStale: true },
      ]);
      productsService.getProductsByIds.mockResolvedValue([{ id: 'p1', name: 'Chair' }]);

      const page = await service.listOpen({});

      expect(page.items).toHaveLength(1);
      expect(page.items[0].id).toBe('ep-1');
      expect(page.hiddenStaleCount).toBe(1);
      expect(page.total).toBe(2);
      expect(page.hasMore).toBe(false);
    });

    // #3162 review — the exact failure mode the review names: a page whose
    // every row is stale renders `items: []`, which must not be read as
    // "end of results" when a further page genuinely exists. `hasMore` is
    // derived from the RAW row count fetched for this page against `total`,
    // never from `items.length`, so it stays correct even here.
    it('reports hasMore from the raw row count, not from items.length, when a page is entirely stale-hidden', async () => {
      episodes.findOpenAll.mockResolvedValue([
        buildEpisode({ id: 'ep-1', productVariantId: 'v1' }),
        buildEpisode({ id: 'ep-2', productVariantId: 'v2' }),
      ]);
      // A real total far larger than this page — a further page exists.
      episodes.countOpen.mockResolvedValue(50);
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v1', productId: 'p1', sku: 'sku-1', attributes: null, isStale: true },
        { id: 'v2', productId: 'p1', sku: 'sku-2', attributes: null, isStale: true },
      ]);
      productsService.getProductsByIds.mockResolvedValue([]);

      const page = await service.listOpen({ offset: 0 });

      expect(page.items).toHaveLength(0);
      expect(page.hiddenStaleCount).toBe(2);
      expect(page.total).toBe(50);
      expect(page.hasMore).toBe(true);
    });

    it('prefers config.currency over the adapter-declared value when they disagree (#3159 review, BLOCKING)', async () => {
      episodes.findOpenAll.mockResolvedValue([buildEpisode({ id: 'ep-1', destinationConnectionId: DEST_ID })]);
      connections.list.mockResolvedValue([buildConnection({ currency: 'EUR' })]);
      destinationCurrencyResolution.resolveForConnection.mockResolvedValue('PLN');

      const page = await service.listOpen({});

      expect(destinationCurrencyResolution.resolveForConnection).toHaveBeenCalledWith(DEST_ID);
      expect(page.items[0].destinationCurrency).toBe('EUR');
    });

    it('falls back to config.currency when the adapter declares nothing', async () => {
      episodes.findOpenAll.mockResolvedValue([buildEpisode({ id: 'ep-1', destinationConnectionId: DEST_ID })]);
      connections.list.mockResolvedValue([buildConnection({ currency: 'PLN' })]);
      destinationCurrencyResolution.resolveForConnection.mockResolvedValue(null);

      const page = await service.listOpen({});

      expect(page.items[0].destinationCurrency).toBe('PLN');
    });

    it('reports destinationCurrency: null when neither the adapter nor config.currency resolves', async () => {
      episodes.findOpenAll.mockResolvedValue([buildEpisode({ id: 'ep-1', destinationConnectionId: DEST_ID })]);
      connections.list.mockResolvedValue([buildConnection()]);
      destinationCurrencyResolution.resolveForConnection.mockResolvedValue(null);

      const page = await service.listOpen({});

      expect(page.items[0].destinationCurrency).toBeNull();
    });

    it('passes a bounded page (default limit) down to the repository, plus includeRecentlyResolved', async () => {
      await service.listOpen({});

      expect(episodes.findOpenAll).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 50, offset: 0, includeRecentlyResolved: true })
      );
    });

    it('computes total over the SAME filter set the page was read with, includeRecentlyResolved included (#3162 re-review, IMPORTANT)', async () => {
      await service.listOpen({ destinationConnectionId: DEST_ID, direction: 'up' });

      expect(episodes.countOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          destinationConnectionId: DEST_ID,
          direction: 'up',
          includeRecentlyResolved: true,
        })
      );
    });

    it('caps an oversized requested limit rather than passing it straight through', async () => {
      await service.listOpen({ limit: 10_000 });

      expect(episodes.findOpenAll).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 200 })
      );
    });

    it('should map the episode cause onto the queue item when the episode is a tax-basis correction', async () => {
      episodes.findOpenAll.mockResolvedValue([
        buildEpisode({ id: 'ep-corr', productVariantId: 'v1', cause: 'tax-basis-correction' }),
        buildEpisode({ id: 'ep-plain', productVariantId: 'v2' }),
      ]);
      episodes.countOpen.mockResolvedValue(2);
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v1', productId: 'p1', sku: 'sku-1', attributes: null, isStale: false },
        { id: 'v2', productId: 'p1', sku: 'sku-2', attributes: null, isStale: false },
      ]);
      productsService.getProductsByIds.mockResolvedValue([{ id: 'p1', name: 'Chair' }]);

      const page = await service.listOpen({});

      const byId = new Map(page.items.map((item) => [item.id, item]));
      expect(byId.get('ep-corr')?.cause).toBe('tax-basis-correction');
      // A correction is not a block: it stays actionable in the queue.
      expect(byId.get('ep-corr')?.blockReason).toBeNull();
      expect(byId.get('ep-plain')?.cause).toBeNull();
    });

    it('batches the connections read instead of one call per distinct id', async () => {
      episodes.findOpenAll.mockResolvedValue([
        buildEpisode({ id: 'ep-1', sourceConnectionId: 'src-a', destinationConnectionId: 'dest-a' }),
        buildEpisode({ id: 'ep-2', sourceConnectionId: 'src-b', destinationConnectionId: 'dest-b' }),
      ]);
      productsService.getVariantsByIds.mockResolvedValue([]);

      await service.listOpen({});

      expect(connections.list).toHaveBeenCalledTimes(1);
      expect(connections.get).not.toHaveBeenCalled();
    });
  });

  describe('listAutoApplied', () => {
    it('enriches each log entry with the product name, variant label, and SKU', async () => {
      autoAppliedLog.findRecent.mockResolvedValue([
        {
          id: 'log-1',
          productVariantId: 'v1',
          destinationConnectionId: 'dest-1',
          sourceConnectionId: 'src-1',
          oldAmount: 34.9,
          newAmount: 36.9,
          currency: 'PLN',
          appliedAt: new Date('2026-09-10T10:00:00.000Z'),
        },
      ]);
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v1', productId: 'p1', sku: 'MUG-350', attributes: { size: '350 ml' }, isStale: false },
      ]);
      productsService.getProductsByIds.mockResolvedValue([{ id: 'p1', name: 'Ceramic Coffee Mug' }]);

      const [view] = await service.listAutoApplied(20);

      expect(productsService.getVariantsByIds).toHaveBeenCalledWith(['v1']);
      expect(productsService.getProductsByIds).toHaveBeenCalledWith(['p1']);
      expect(view).toMatchObject({
        id: 'log-1',
        productVariantId: 'v1',
        productName: 'Ceramic Coffee Mug',
        variantLabel: '350 ml',
        sku: 'MUG-350',
      });
    });

    it('short-circuits with no product lookups when the log is empty', async () => {
      autoAppliedLog.findRecent.mockResolvedValue([]);

      const views = await service.listAutoApplied(20);

      expect(views).toEqual([]);
      expect(productsService.getVariantsByIds).not.toHaveBeenCalled();
    });

    it('reports null (never a fallback sentence) product/label/sku when the variant cannot be resolved', async () => {
      autoAppliedLog.findRecent.mockResolvedValue([
        {
          id: 'log-1',
          productVariantId: 'v-deleted',
          destinationConnectionId: 'dest-1',
          sourceConnectionId: 'src-1',
          oldAmount: 10,
          newAmount: 12,
          currency: 'PLN',
          appliedAt: new Date('2026-09-10T10:00:00.000Z'),
        },
      ]);
      productsService.getVariantsByIds.mockResolvedValue([]);
      productsService.getProductsByIds.mockResolvedValue([]);

      const [view] = await service.listAutoApplied(20);

      expect(view).toMatchObject({ productName: null, variantLabel: null, sku: null });
    });

    it('reports a null product name (never asserting the variant name) when the variant resolves but its product does not', async () => {
      autoAppliedLog.findRecent.mockResolvedValue([
        {
          id: 'log-1',
          productVariantId: 'v1',
          destinationConnectionId: 'dest-1',
          sourceConnectionId: 'src-1',
          oldAmount: 10,
          newAmount: 12,
          currency: 'PLN',
          appliedAt: new Date('2026-09-10T10:00:00.000Z'),
        },
      ]);
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v1', productId: 'p-deleted', sku: 'MUG-350', attributes: { size: '350 ml' }, isStale: false },
      ]);
      productsService.getProductsByIds.mockResolvedValue([]);

      const [view] = await service.listAutoApplied(20);

      expect(view).toMatchObject({ productName: null, variantLabel: '350 ml', sku: 'MUG-350' });
    });
  });

  describe('countOpen', () => {
    // The repository docblock states that badge/tab counters "never set the
    // flag and keep the strictly-open predicate" — distinct from `listOpen`,
    // which unconditionally forces `includeRecentlyResolved: true` onto its
    // OWN `total` read. This is the assertion that pins the distinction
    // (#3162 re-review, SUGGESTION): `countOpen` is a bare passthrough, so a
    // badge/tab caller's filters reach the repository exactly as given,
    // never widened to also surface a recently-ignored row.
    it('passes filters straight through, never adding includeRecentlyResolved', async () => {
      episodes.countOpen.mockResolvedValue(3);

      const total = await service.countOpen({ destinationConnectionId: DEST_ID });

      expect(total).toBe(3);
      expect(episodes.countOpen).toHaveBeenCalledWith({ destinationConnectionId: DEST_ID });
      expect(episodes.countOpen).toHaveBeenCalledTimes(1);
    });

    it('does not strip an explicit includeRecentlyResolved a caller passed — it only refuses to ADD one', async () => {
      episodes.countOpen.mockResolvedValue(1);

      await service.countOpen({ destinationConnectionId: DEST_ID, includeRecentlyResolved: true });

      expect(episodes.countOpen).toHaveBeenCalledWith({
        destinationConnectionId: DEST_ID,
        includeRecentlyResolved: true,
      });
    });
  });
});
