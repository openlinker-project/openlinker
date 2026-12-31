/**
 * Price Change Detection Service tests (#3143, ADR-072)
 *
 * @module libs/core/src/listings/application/services/__tests__
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { ConnectionPort, IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import { PriceChangeDetectionService } from '../price-change-detection.service';
import { PriceChangeEpisode } from '../../../domain/entities/price-change-episode.entity';
import type { PriceChangeCause } from '../../../domain/types/price-change-episode.types';
import type { PriceChangeEpisodeRepositoryPort } from '../../../domain/ports/price-change-episode-repository.port';
import type { IDestinationCurrencyResolutionService } from '../destination-currency-resolution.service.interface';

const VARIANT_ID = 'ol_variant_1';
const DEST_ID = 'dest-conn-1';
const SRC_ID = 'src-conn-1';

function buildConnection(config: Record<string, unknown> = {}, status = 'active'): Connection {
  return new Connection(
    DEST_ID,
    'allegro',
    'Allegro — PL',
    status as Connection['status'],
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
    productVariantId: VARIANT_ID,
    destinationConnectionId: DEST_ID,
    sourceConnectionId: SRC_ID,
    sourceCurrency: 'PLN',
    sourceOldAmount: 350,
    sourceNewAmount: 327,
    computedOldAmount: 427,
    computedNewAmount: 399,
    manualPriceOverride: null,
    manualPriceOverrideSetAt: null,
    blockReason: null,
    detectedAt: new Date(),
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
    base.blockReason,
    base.detectedAt,
    base.refreshedAt,
    base.resolvedAt,
    base.resolution,
    base.resolvedByUserId,
    base.createdAt,
    base.updatedAt,
    base.claimedAt,
    // ADR-077: carried through so the default `upsertOpen` mock below hands
    // back the cause it was written with, exactly like the repository does.
    base.cause
  );
}

describe('PriceChangeDetectionService', () => {
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let connections: jest.Mocked<ConnectionPort>;
  let episodes: jest.Mocked<PriceChangeEpisodeRepositoryPort>;
  let jobEnqueue: jest.Mocked<JobEnqueuePort>;
  let destinationCurrencyResolution: jest.Mocked<IDestinationCurrencyResolutionService>;
  let service: PriceChangeDetectionService;

  beforeEach(() => {
    identifierMapping = {
      getExternalIds: jest.fn(),
    } as unknown as jest.Mocked<IIdentifierMappingService>;
    connections = {
      get: jest.fn(),
    } as unknown as jest.Mocked<ConnectionPort>;
    episodes = {
      findOpenByKey: jest.fn(),
      findLastResolvedByKey: jest.fn(),
      upsertOpen: jest.fn(),
    } as unknown as jest.Mocked<PriceChangeEpisodeRepositoryPort>;
    jobEnqueue = {
      enqueueJob: jest.fn(),
    } as unknown as jest.Mocked<JobEnqueuePort>;
    // Defaults to `null` — no adapter-declared value — so every existing
    // test's `buildConnection({ currency: '...' })` fallback path is
    // unaffected; tests exercising the adapter-declared resolution path
    // override this per-case (#3203).
    destinationCurrencyResolution = {
      resolveForConnection: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<IDestinationCurrencyResolutionService>;

    service = new PriceChangeDetectionService(
      identifierMapping,
      connections,
      episodes,
      jobEnqueue,
      destinationCurrencyResolution
    );

    identifierMapping.getExternalIds.mockImplementation((entityType) =>
      Promise.resolve(
        entityType === 'Offer'
          ? [{ connectionId: DEST_ID, externalId: 'x', platformType: 'allegro', entityType }]
          : []
      )
    );
    connections.get.mockResolvedValue(buildConnection());
    episodes.findOpenByKey.mockResolvedValue(null);
    episodes.findLastResolvedByKey.mockResolvedValue(null);
    // The episode is opened/refreshed FIRST in every mode now (#3159 review)
    // — `upsertOpen` is unconditionally awaited and destructured, so every
    // test needs a resolved value even where the assertion is only about
    // whether it was CALLED. Individual tests override the episode id when
    // it matters (e.g. the automatic-apply idempotency key).
    episodes.upsertOpen.mockImplementation((input) =>
      Promise.resolve({
        episode: buildEpisode({ ...input, id: 'ep-1' }),
        wasRefresh: false,
      })
    );
  });

  it('does nothing when the source price has not actually changed', async () => {
    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 350,
      sourceCurrency: 'PLN',
    });

    expect(identifierMapping.getExternalIds).not.toHaveBeenCalled();
  });

  it('opens an episode for a manual-mode destination on a real price change', async () => {
    // Matching currency so `blockReason` stays `null` — the destination
    // currency being unknown (destination-currency-unknown) is covered by
    // its own test below.
    connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        productVariantId: VARIANT_ID,
        destinationConnectionId: DEST_ID,
        sourceConnectionId: SRC_ID,
        sourceNewAmount: 327,
        blockReason: null,
      })
    );
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('asks for no approval of a price the catalogue stream of the shop sends (#4710)', async () => {
    const change = {
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    };
    const config = { currency: 'PLN', masterCatalogConnectionId: SRC_ID, catalogueStream: { enabled: true } };
    connections.get.mockResolvedValue(buildConnection(config));
    await service.onMasterPriceChanged(change);
    expect(episodes.upsertOpen).not.toHaveBeenCalled();
  });

  it('still asks for approval when the price comes from another master than the streamed one', async () => {
    connections.get.mockResolvedValue(
      buildConnection({ currency: 'PLN', masterCatalogConnectionId: 'other', catalogueStream: { enabled: true } })
    );
    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });
    expect(episodes.upsertOpen).toHaveBeenCalled();
  });

  it('sets blockReason: currency-mismatch and does not enqueue automatically, even if the pair is automatic', async () => {
    connections.get.mockResolvedValue(
      buildConnection({
        currency: 'EUR',
        priceSyncMode: { default: 'automatic', sourceOverrides: {} },
      })
    );

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({ blockReason: 'currency-mismatch' })
    );
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('bypasses the review queue and enqueues directly for an automatic-mode destination — but still opens the episode (#3159 review)', async () => {
    // Matching currency, so the automatic bypass is not blocked by the new
    // destination-currency-unknown reason — see the dedicated test below for
    // that interaction.
    connections.get.mockResolvedValue(
      buildConnection({
        currency: 'PLN',
        priceSyncMode: { default: 'automatic', sourceOverrides: {} },
      })
    );
    episodes.upsertOpen.mockResolvedValueOnce({
      episode: buildEpisode({ id: 'ep-auto-1' }),
      wasRefresh: false,
    });

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    // The episode is now opened FIRST in every mode, including automatic —
    // an automatic-mode pair is never a silent bypass with no persisted
    // trace (the #3159 BLOCKING finding).
    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        productVariantId: VARIANT_ID,
        destinationConnectionId: DEST_ID,
        sourceConnectionId: SRC_ID,
        sourceNewAmount: 327,
        blockReason: null,
      })
    );
    // The apply job's idempotency key is keyed on the EPISODE's own id, never
    // the raw amount — a price that later reverts to an earlier value would
    // otherwise collide with a stale key forever.
    expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: 'pricing.propagateToMarketplaces',
        connectionId: DEST_ID,
        idempotencyKey: 'pricing:episode:ep-auto-1:auto',
        payload: expect.objectContaining({
          episodeId: 'ep-auto-1',
          productVariantId: VARIANT_ID,
          destinationConnectionId: DEST_ID,
          sourceConnectionId: SRC_ID,
          automatic: true,
        }),
      })
    );
  });

  it('logs rather than silently discarding a duplicate automatic-apply enqueue', async () => {
    connections.get.mockResolvedValue(
      buildConnection({
        currency: 'PLN',
        priceSyncMode: { default: 'automatic', sourceOverrides: {} },
      })
    );
    episodes.upsertOpen.mockResolvedValueOnce({
      episode: buildEpisode({ id: 'ep-auto-2' }),
      wasRefresh: false,
    });
    jobEnqueue.enqueueJob.mockResolvedValueOnce({ jobId: 'job-1', isExisting: true });
    const warnSpy = jest.spyOn(service['logger'], 'warn');

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('ep-auto-2'));
  });

  it('re-enqueues for a STILL-OPEN episode that genuinely refreshed in automatic mode (#3159 review, IMPORTANT)', async () => {
    connections.get.mockResolvedValue(
      buildConnection({
        currency: 'PLN',
        priceSyncMode: { default: 'automatic', sourceOverrides: {} },
      })
    );
    // The episode was ALREADY open (from an earlier automatic-mode detection
    // whose apply job may already be enqueued/run) with no prior refresh.
    episodes.findOpenByKey.mockResolvedValue(buildEpisode({ id: 'ep-auto-3', refreshedAt: null }));
    const refreshedAt = new Date('2026-09-11T12:00:00.000Z');
    episodes.upsertOpen.mockResolvedValueOnce({
      episode: buildEpisode({ id: 'ep-auto-3', refreshedAt }),
      wasRefresh: true,
    });

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 327,
      sourceNewAmount: 310,
      sourceCurrency: 'PLN',
    });

    // A DISTINCT key from the bare `pricing:episode:{id}:auto` — colliding
    // with it would either silently drop this enqueue (a stale key from the
    // first promotion) or, worse, be indistinguishable from it to a reader.
    expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: `pricing:episode:ep-auto-3:auto:${refreshedAt.getTime()}`,
      })
    );
  });

  it('does NOT re-enqueue for a still-open episode that was not genuinely refreshed (a repeat of an already-stored price) in automatic mode', async () => {
    connections.get.mockResolvedValue(
      buildConnection({
        currency: 'PLN',
        priceSyncMode: { default: 'automatic', sourceOverrides: {} },
      })
    );
    // The episode is open and `refreshedAt` stays exactly what it was before
    // this call — the SQL conflict arm only stamps it when the incoming
    // `sourceNewAmount` genuinely differs from what was already stored.
    episodes.findOpenByKey.mockResolvedValue(buildEpisode({ id: 'ep-auto-4', refreshedAt: null }));
    episodes.upsertOpen.mockResolvedValueOnce({
      episode: buildEpisode({ id: 'ep-auto-4', refreshedAt: null }),
      wasRefresh: true,
    });

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 327,
      sourceNewAmount: 310,
      sourceCurrency: 'PLN',
    });

    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('caches a destination connection lookup across calls, rather than re-fetching per variant (#3159 review, IMPORTANT)', async () => {
    connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });
    await service.onMasterPriceChanged({
      productVariantId: 'ol_variant_2',
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 300,
      sourceCurrency: 'PLN',
    });

    expect(connections.get).toHaveBeenCalledTimes(1);
  });

  it('blocks the automatic bypass (but still opens a reviewable episode) when the destination currency is unknown', async () => {
    // No `currency` configured — the common real-world case (#3159 review):
    // `readConnectionCurrency` resolves `null` here.
    connections.get.mockResolvedValue(
      buildConnection({ priceSyncMode: { default: 'automatic', sourceOverrides: {} } })
    );

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({ blockReason: 'destination-currency-unknown' })
    );
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('resolves the destination currency from the adapter-declared value when config.currency is not set (#3203)', async () => {
    // No `currency` on `config` — the pre-#3203 default state for every
    // destination form in the tree. The adapter declares 'PLN' instead.
    connections.get.mockResolvedValue(
      buildConnection({ priceSyncMode: { default: 'automatic', sourceOverrides: {} } })
    );
    destinationCurrencyResolution.resolveForConnection.mockResolvedValue('PLN');

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    expect(destinationCurrencyResolution.resolveForConnection).toHaveBeenCalledWith(DEST_ID);
    expect(episodes.upsertOpen).toHaveBeenCalledWith(expect.objectContaining({ blockReason: null }));
    expect(jobEnqueue.enqueueJob).toHaveBeenCalled();
  });

  it('prefers `config.currency` over the adapter-declared value when they disagree (#3159 review, BLOCKING)', async () => {
    // The operator's own statement about their account must win over a
    // fixed adapter assumption (e.g. Allegro's PL-first 'PLN' on an
    // allegro-cz/-sk/-hu seller) — or they have no remedy left in the
    // product for a wrong adapter guess (#2229: operator narrows adapter,
    // never the reverse).
    connections.get.mockResolvedValue(buildConnection({ currency: 'EUR' }));
    destinationCurrencyResolution.resolveForConnection.mockResolvedValue('PLN');

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'EUR',
    });

    expect(episodes.upsertOpen).toHaveBeenCalledWith(expect.objectContaining({ blockReason: null }));
  });

  it('caches the resolved destination currency across calls, rather than re-resolving per variant', async () => {
    connections.get.mockResolvedValue(buildConnection());
    destinationCurrencyResolution.resolveForConnection.mockResolvedValue('PLN');

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });
    await service.onMasterPriceChanged({
      productVariantId: 'ol_variant_2',
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 300,
      sourceCurrency: 'PLN',
    });

    expect(destinationCurrencyResolution.resolveForConnection).toHaveBeenCalledTimes(1);
  });

  it('refreshes the SAME open episode on re-detection rather than skipping it', async () => {
    episodes.findOpenByKey.mockResolvedValue(buildEpisode());

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 327,
      sourceNewAmount: 310,
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({ sourceNewAmount: 310, computedOldAmount: 427 })
    );
  });

  it('skips a destination with an unknown/inactive connection', async () => {
    connections.get.mockRejectedValue(new Error('not found'));

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 350,
      sourceNewAmount: 327,
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).not.toHaveBeenCalled();
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('does nothing when the rule-computed price is unchanged from the last resolved episode', async () => {
    // Matching currency so `blockReason` stays `null` — otherwise the new
    // destination-currency-unknown reason would keep the "nothing changed"
    // guard from short-circuiting (it deliberately never short-circuits a
    // blocked pair), unrelated to what this test is about.
    connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));
    episodes.findLastResolvedByKey.mockResolvedValue(
      buildEpisode({ resolvedAt: new Date(), resolution: 'accepted', computedNewAmount: 350 })
    );

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: 327,
      sourceNewAmount: 350, // passthrough rule (default connection config) => computed == 350
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).not.toHaveBeenCalled();
  });

  it('records a null computedOldAmount (never 0) for a brand-new mapping with no baseline at all (#3159 review)', async () => {
    connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));
    // No last-resolved episode AND no `sourceOldAmount` — genuinely nothing
    // to compare against.
    episodes.findLastResolvedByKey.mockResolvedValue(null);

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: null,
      sourceNewAmount: 430.5,
      sourceCurrency: 'PLN',
    });

    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({ computedOldAmount: null, computedNewAmount: 430.5 })
    );
  });

  it('never fabricates sourceOldAmount as old = new when the source reports no prior price (#3159 review, BLOCKING)', async () => {
    connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));
    episodes.findLastResolvedByKey.mockResolvedValue(null);

    await service.onMasterPriceChanged({
      productVariantId: VARIANT_ID,
      sourceConnectionId: SRC_ID,
      sourceOldAmount: null,
      sourceNewAmount: 430.5,
      sourceCurrency: 'PLN',
    });

    // The exact defect: `?? observation.sourceNewAmount` would have written
    // `sourceOldAmount: 430.5` here, persisting a fabricated "changed from
    // 430.50 to 430.50" fact the source never asserted.
    expect(episodes.upsertOpen).toHaveBeenCalledWith(
      expect.objectContaining({ sourceOldAmount: null, sourceNewAmount: 430.5 })
    );
  });
  describe('tax-basis correction (ADR-077)', () => {
    const automaticPln = (): Connection =>
      buildConnection({
        currency: 'PLN',
        priceSyncMode: { default: 'automatic', sourceOverrides: {} },
      });

    it('should write the observation cause onto the episode when the change is a tax-basis correction', async () => {
      connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 100,
        sourceNewAmount: 123,
        sourceCurrency: 'PLN',
        cause: 'tax-basis-correction',
      });

      expect(episodes.upsertOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceOldAmount: 100,
          sourceNewAmount: 123,
          blockReason: null,
          cause: 'tax-basis-correction',
        })
      );
    });

    it('should write a null cause when the observation is an ordinary price move', async () => {
      connections.get.mockResolvedValue(buildConnection({ currency: 'PLN' }));

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 350,
        sourceNewAmount: 327,
        sourceCurrency: 'PLN',
      });

      expect(episodes.upsertOpen).toHaveBeenCalledWith(expect.objectContaining({ cause: null }));
    });

    it('should open the episode for review but never auto-apply it when a correction lands on an automatic pair with no block reason', async () => {
      connections.get.mockResolvedValue(automaticPln());

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 100,
        sourceNewAmount: 123,
        sourceCurrency: 'PLN',
        cause: 'tax-basis-correction',
      });

      // Still opened, unblocked: an operator can accept it in the queue.
      expect(episodes.upsertOpen).toHaveBeenCalledTimes(1);
      expect(episodes.upsertOpen).toHaveBeenCalledWith(
        expect.objectContaining({ blockReason: null, cause: 'tax-basis-correction' })
      );
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should not auto-apply a genuinely refreshed correction episode when the re-detection carries no cause', async () => {
      // The STORED cause decides, not the observation's: the episode was opened
      // as a correction and is still open, and a later ordinary move refreshes
      // it. The repository keeps the cause (COALESCE), so the returned episode
      // still carries it.
      connections.get.mockResolvedValue(automaticPln());
      episodes.findOpenByKey.mockResolvedValue(
        buildEpisode({ id: 'ep-corr-1', refreshedAt: null, cause: 'tax-basis-correction' })
      );
      const refreshedAt = new Date('2026-10-12T12:00:00.000Z');
      episodes.upsertOpen.mockResolvedValueOnce({
        episode: buildEpisode({ id: 'ep-corr-1', refreshedAt, cause: 'tax-basis-correction' }),
        wasRefresh: true,
      });

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 123,
        sourceNewAmount: 130,
        sourceCurrency: 'PLN',
      });

      expect(episodes.upsertOpen).toHaveBeenCalledWith(expect.objectContaining({ cause: null }));
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should hold for review an episode whose stored cause is one this build does not know', async () => {
      // Fail-safe direction: only an episode with NO cause may auto-apply, so a
      // cause added later is held until someone decides otherwise.
      connections.get.mockResolvedValue(automaticPln());
      episodes.upsertOpen.mockResolvedValueOnce({
        episode: buildEpisode({
          id: 'ep-future-1',
          cause: 'some-future-cause' as unknown as PriceChangeCause,
        }),
        wasRefresh: false,
      });

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 100,
        sourceNewAmount: 110,
        sourceCurrency: 'PLN',
      });

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should still auto-apply an ordinary price move on an automatic pair', async () => {
      connections.get.mockResolvedValue(automaticPln());
      episodes.upsertOpen.mockResolvedValueOnce({
        episode: buildEpisode({ id: 'ep-ordinary-1', cause: null }),
        wasRefresh: false,
      });
      jobEnqueue.enqueueJob.mockResolvedValueOnce({ jobId: 'job-ordinary-1', isExisting: false });

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 350,
        sourceNewAmount: 327,
        sourceCurrency: 'PLN',
      });

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: 'pricing:episode:ep-ordinary-1:auto' })
      );
    });

    it('should keep a blocked correction blocked and not enqueue it', async () => {
      connections.get.mockResolvedValue(
        buildConnection({
          currency: 'EUR',
          priceSyncMode: { default: 'automatic', sourceOverrides: {} },
        })
      );

      await service.onMasterPriceChanged({
        productVariantId: VARIANT_ID,
        sourceConnectionId: SRC_ID,
        sourceOldAmount: 100,
        sourceNewAmount: 123,
        sourceCurrency: 'PLN',
        cause: 'tax-basis-correction',
      });

      expect(episodes.upsertOpen).toHaveBeenCalledWith(
        expect.objectContaining({ blockReason: 'currency-mismatch', cause: 'tax-basis-correction' })
      );
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });
  });
});
