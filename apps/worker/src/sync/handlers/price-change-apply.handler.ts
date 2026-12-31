/**
 * Price Change Apply Handler (#3144, ADR-072)
 *
 * Handles `pricing.propagateToMarketplaces` — the terminal write for a single
 * price change, whether it arrived via an accepted/edited review-queue
 * episode or directly from an `automatic`-mode detection (#3143).
 *
 * A thin shell (#3161 review, BLOCKING — "sync orchestration policies live in
 * core application services … not in worker handlers",
 * architecture-overview.md § 7 Sync Manager): payload parsing only. All
 * orchestration (capability selection, mapping lookup, availability read,
 * command building, adapter dispatch, episode resolution, auto-applied-log
 * write, bulk-progress advancement) lives in
 * `IPriceChangeApplyService.applyPriceChange`
 * (`libs/core/src/listings/application/services/price-change-apply.service.ts`),
 * which is also what let two `*RepositoryPort` cross-context imports move
 * out of this file (`check-cross-context-imports.mjs` denies a
 * `*RepositoryPort` import from any consumer outside `libs/core`).
 *
 * Follows ADR-007's status/outcome split: the service resolves normally with
 * `outcome: 'business_failure'` for a deterministic condition (a currency
 * mismatch, a missing episode, a destination with neither capability
 * enabled, a seller-frozen price, a rejected shop publish) — never a throw,
 * since retrying an identical call cannot change any of those. A transient
 * error (network failure, an unclassified marketplace/shop rejection)
 * propagates and is wrapped here into `SyncJobExecutionError` with `cause`
 * preserved, so `SyncJobRunner`'s per-plugin `RetryClassifierPort` machinery
 * can still recognise a deterministic adapter-native rejection.
 *
 * Drain-claim batching (#4764, the #3986 pattern): when the destination
 * declares a batch price write, the job claims up to
 * `OL_PRICE_APPLY_DRAIN_BATCH_SIZE` queued price changes of the same
 * destination and hands them to `applyPriceChanges` in one call. Each claimed
 * job keeps its own row and is settled here, as the runner would have settled
 * it alone. A destination without the batch write runs one job at a time, as
 * before.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import type {
  SyncJobHandler,
  SyncJobHandlerResult,
  SyncJob as SyncJobEntity,
} from '@openlinker/core/sync';
import {
  RETRY_CLASSIFIER_REGISTRY_TOKEN,
  RetryClassifierRegistryService,
  SYNC_JOB_REPOSITORY_TOKEN,
  SyncJobExecutionError,
  SyncJobRepositoryPort,
} from '@openlinker/core/sync';
import {
  type IPriceChangeApplyService,
  PRICE_CHANGE_APPLY_SERVICE_TOKEN,
  type PriceChangeApplyInput,
  type PriceChangeBatchApplyResult,
} from '@openlinker/core/listings';
import { DrainedPeerSettler } from './drained-peer-settler';

type SyncJob = SyncJobEntity;

/** Price changes per drained call (#4764). 1 disables the drain; clamped to 1..100. */
const DRAIN_BATCH_SIZE_DEFAULT = 50;
const DRAIN_BATCH_SIZE_MAX = 100;

/** Read per call so a change needs no restart; invalid values fall back to the default. */
export function resolvePriceApplyDrainBatchSize(
  raw: string | undefined = process.env.OL_PRICE_APPLY_DRAIN_BATCH_SIZE
): number {
  const parsed = Number(raw);
  if (raw === undefined || raw === '' || !Number.isFinite(parsed)) {
    return DRAIN_BATCH_SIZE_DEFAULT;
  }
  return Math.min(DRAIN_BATCH_SIZE_MAX, Math.max(1, Math.floor(parsed)));
}

@Injectable()
export class PriceChangeApplyHandler implements SyncJobHandler {
  private readonly logger = new Logger(PriceChangeApplyHandler.name);
  private readonly peerSettler: DrainedPeerSettler;

  constructor(
    @Inject(PRICE_CHANGE_APPLY_SERVICE_TOKEN)
    private readonly priceChangeApply: IPriceChangeApplyService,
    // #4764 - the drain claims queued price changes of the same destination.
    @Inject(SYNC_JOB_REPOSITORY_TOKEN)
    private readonly jobRepository: SyncJobRepositoryPort,
    // Drained peers are settled here, so they need the runner's classifier.
    @Inject(RETRY_CLASSIFIER_REGISTRY_TOKEN)
    retryClassifierRegistry: RetryClassifierRegistryService
  ) {
    this.peerSettler = new DrainedPeerSettler(jobRepository, retryClassifierRegistry, this.logger);
  }

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const payload = this.getPayload(job);

    this.logger.log(
      `Executing pricing.propagateToMarketplaces job ${job.id} for connection ${job.connectionId} ` +
        `(variant=${payload.productVariantId}, amount=${payload.amount} ${payload.currency}, automatic=${payload.automatic})`
    );

    const peers = await this.claimPeers(job, payload);
    if (peers.length > 0) {
      return this.executeDrained(job, payload, peers);
    }

    try {
      const result = await this.priceChangeApply.applyPriceChange(payload);
      return { outcome: result.outcome };
    } catch (error) {
      throw this.toExecutionError(job, error);
    }
  }

  /**
   * Claims queued price changes of this job's destination, only when the
   * destination writes prices in batches. A failed check or claim runs this
   * job alone.
   */
  private async claimPeers(job: SyncJob, payload: PriceChangeApplyInput): Promise<SyncJob[]> {
    const size = resolvePriceApplyDrainBatchSize();
    if (size <= 1 || !job.lockedBy) {
      return [];
    }
    try {
      if (!(await this.priceChangeApply.supportsBatchedApply(payload.destinationConnectionId))) {
        return [];
      }
      return await this.jobRepository.claimQueuedPeers({
        jobType: job.jobType,
        connectionId: job.connectionId,
        limit: size - 1,
        workerId: job.lockedBy,
        excludeJobId: job.id,
      });
    } catch (error) {
      this.logger.warn(
        `Peer claim failed for job ${job.id}; processing it alone: ${error instanceof Error ? error.message : String(error)}`
      );
      return [];
    }
  }

  private async executeDrained(
    job: SyncJob,
    payload: PriceChangeApplyInput,
    claimed: SyncJob[]
  ): Promise<SyncJobHandlerResult> {
    const entries: Array<{ job: SyncJob; input: PriceChangeApplyInput }> = [{ job, input: payload }];
    for (const peer of claimed) {
      try {
        entries.push({ job: peer, input: this.getPayload(peer) });
      } catch (error) {
        await this.peerSettler.fail(
          peer,
          error instanceof Error ? error.message : 'Invalid payload for a price change'
        );
      }
    }
    // Oldest first, so that a later price for the same offer is sent last.
    entries.sort((a, b) => new Date(a.job.createdAt).getTime() - new Date(b.job.createdAt).getTime());
    const peers = entries.filter((entry) => entry.job !== job);
    this.logger.log(
      `Drained ${String(peers.length)} price change(s) into job ${job.id} (connection: ${job.connectionId})`
    );

    const startedAt = Date.now();
    const stopHeartbeat = this.peerSettler.startHeartbeat(peers.map((entry) => entry.job));
    let results: PriceChangeBatchApplyResult[];
    try {
      results = await this.priceChangeApply.applyPriceChanges(entries.map((entry) => entry.input));
    } catch (error) {
      stopHeartbeat();
      for (const entry of peers) {
        await this.peerSettler.release(
          entry.job,
          'Released: drained price batch failed as a whole, re-queued to run alone (#4764)'
        );
      }
      throw this.toExecutionError(job, error);
    }
    stopHeartbeat();
    const attemptDurationMs = Date.now() - startedAt;

    let own: PriceChangeBatchApplyResult | undefined;
    for (const [index, entry] of entries.entries()) {
      const result = results[index];
      if (entry.job === job) {
        own = result;
      } else if (result === undefined) {
        await this.peerSettler.fail(entry.job, 'No result returned for a drained price change');
      } else if (result.outcome === 'error') {
        await this.peerSettler.fail(
          entry.job,
          `Price propagation failed: ${errorMessage(result.error)}`,
          result.error,
          attemptDurationMs
        );
      } else {
        await this.peerSettler.succeed(entry.job, result.outcome);
      }
    }

    if (own === undefined) {
      throw this.toExecutionError(job, new Error('No result returned for this price change'));
    }
    if (own.outcome === 'error') {
      throw this.toExecutionError(job, own.error);
    }
    return { outcome: own.outcome };
  }

  private toExecutionError(job: SyncJob, error: unknown): SyncJobExecutionError {
    return new SyncJobExecutionError(
      `Price propagation failed: ${errorMessage(error)}`,
      job.id,
      job.jobType,
      job.connectionId,
      error instanceof Error ? error : undefined
    );
  }

  private getPayload(job: SyncJob): PriceChangeApplyInput {
    const payload = job.payload as unknown as Partial<PriceChangeApplyInput>;

    if (!payload || typeof payload !== 'object') {
      throw new SyncJobExecutionError(`Missing payload for job: ${job.id}`, job.id, job.jobType, job.connectionId);
    }
    if (!payload.productVariantId || typeof payload.productVariantId !== 'string') {
      throw new SyncJobExecutionError(
        `Missing or invalid productVariantId in payload: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    if (!payload.destinationConnectionId || typeof payload.destinationConnectionId !== 'string') {
      throw new SyncJobExecutionError(
        `Missing or invalid destinationConnectionId in payload: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    if (!payload.sourceConnectionId || typeof payload.sourceConnectionId !== 'string') {
      throw new SyncJobExecutionError(
        `Missing or invalid sourceConnectionId in payload: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount)) {
      throw new SyncJobExecutionError(
        `Missing or invalid amount in payload: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    if (!payload.currency || typeof payload.currency !== 'string') {
      throw new SyncJobExecutionError(
        `Missing or invalid currency in payload: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }

    return {
      productVariantId: payload.productVariantId,
      destinationConnectionId: payload.destinationConnectionId,
      sourceConnectionId: payload.sourceConnectionId,
      amount: payload.amount,
      currency: payload.currency,
      automatic: payload.automatic === true,
      episodeId: payload.episodeId,
      claimedAt: payload.claimedAt,
      manualPriceOverride: payload.manualPriceOverride,
      resolvedByUserId: payload.resolvedByUserId,
      batchId: payload.batchId,
    };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
