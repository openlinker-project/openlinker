/**
 * Drained Peer Settler
 *
 * Settles the queued peer jobs that a handler claimed into its own run
 * (#3986 drain-claim batching). The runner settles only the job it claimed, so
 * a draining handler records each peer's end itself: success, failure with the
 * runner's own classification, or a release back to the queue.
 *
 * Shared by `MasterProductSyncHandler` and `PriceChangeApplyHandler` (#4764),
 * so a peer takes the path it would have taken had it run alone.
 *
 * @module apps/worker/src/sync/handlers
 */
import type {
  JobOutcome,
  JobOutcomeReason,
  RetryClassifierRegistryService,
  SyncJob,
  SyncJobRepositoryPort,
} from '@openlinker/core/sync';
import type { Logger } from '@openlinker/shared/logging';

import {
  MAX_DEFERRED_TOTAL_SECONDS_DEFAULT,
  RATE_LIMIT_TIMEOUT_REQUEUE_DELAY_SECONDS,
  calculateRetryBackoffSeconds,
  isNonRetryableFailure,
  isRateLimitTimeoutFailure,
  resolveFailureDeferral,
} from '../job-failure-policy';

/**
 * Peers are claimed `running` with `lockedAt = now`; stuck-job recovery requeues
 * a row whose lock is older than its timeout (15 min). A long drain can outlast
 * that, so the peers are heartbeated while it runs (the runner's own cadence,
 * `heartbeat` is guarded on `lockedBy`).
 */
const PEER_HEARTBEAT_INTERVAL_MS = 3 * 60 * 1000;

function resolveMaxDeferredTotalSeconds(raw: string | undefined): number {
  const parsed = Number(raw);
  return raw === undefined || raw === '' || !Number.isFinite(parsed) || parsed < 1
    ? MAX_DEFERRED_TOTAL_SECONDS_DEFAULT
    : Math.round(parsed);
}

export class DrainedPeerSettler {
  constructor(
    private readonly jobRepository: SyncJobRepositoryPort,
    private readonly retryClassifierRegistry: RetryClassifierRegistryService,
    private readonly logger: Logger
  ) {}

  /** Heartbeats the peers until the returned function is called. */
  startHeartbeat(peers: readonly SyncJob[]): () => void {
    const heartbeat = setInterval(() => {
      for (const peer of peers) {
        void this.jobRepository.heartbeat(peer.id, peer.lockedBy ?? '').catch((error) => {
          this.logger.warn(
            `Heartbeat failed for drained peer ${peer.id}: ${error instanceof Error ? error.message : String(error)}`
          );
        });
      }
    }, PEER_HEARTBEAT_INTERVAL_MS);
    if (typeof heartbeat.unref === 'function') {
      heartbeat.unref();
    }
    return () => clearInterval(heartbeat);
  }

  async succeed(
    peer: SyncJob,
    outcome: JobOutcome,
    outcomeReason?: JobOutcomeReason
  ): Promise<void> {
    try {
      await (outcomeReason === undefined
        ? this.jobRepository.markSucceeded(peer.id, outcome)
        : this.jobRepository.markSucceeded(peer.id, outcome, outcomeReason));
    } catch (error) {
      // Leaving the row `running` lets stuck-job recovery requeue it. Both
      // drained jobs are safe to run again.
      this.logger.error(
        `Could not mark drained peer ${peer.id} succeeded: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Per-peer failure, classified exactly as `SyncJobRunner.handleJobFailure`
   * would have classified it had the peer run alone: limiter timeout and
   * 429/503/contended deferrals are penalty-free (inside the deferral budget),
   * a non-retryable error dies at once, anything else takes the ordinary ladder.
   * With no original `error` (an invalid payload) it is the ladder alone.
   * Unlike the runner, a credential rejection does not flag the connection
   * `needs_reauth` here: the own job of the same drain fails on the same
   * credentials and the runner flags it from that.
   */
  async fail(
    peer: SyncJob,
    message: string,
    error?: unknown,
    attemptDurationMs?: number
  ): Promise<void> {
    try {
      if (error !== undefined) {
        if (isRateLimitTimeoutFailure(error)) {
          await this.jobRepository.requeueWithoutPenalty(
            peer.id,
            message,
            new Date(Date.now() + RATE_LIMIT_TIMEOUT_REQUEUE_DELAY_SECONDS * 1000),
            { lastAttemptDurationMs: null }
          );
          return;
        }
        const registries = { retry: this.retryClassifierRegistry };
        if (isNonRetryableFailure(error, registries)) {
          await this.jobRepository.markDead(peer.id, message, attemptDurationMs);
          return;
        }
        const deferral = resolveFailureDeferral(error, registries);
        if (deferral !== null) {
          const budgetMs =
            resolveMaxDeferredTotalSeconds(process.env.OL_JOB_MAX_DEFERRED_WAIT_SECONDS) * 1000;
          const deferredTotalMs = (peer.deferredTotalMs ?? 0) + deferral.delaySeconds * 1000;
          if (deferredTotalMs <= budgetMs) {
            await this.jobRepository.requeueWithoutPenalty(
              peer.id,
              `${deferral.reason} (deferred ${Math.round(deferredTotalMs / 1000)}s of ` +
                `${Math.round(budgetMs / 1000)}s budget): ${message}`,
              new Date(Date.now() + deferral.delaySeconds * 1000),
              { lastAttemptDurationMs: attemptDurationMs ?? null, deferredTotalMs }
            );
            return;
          }
        }
      }
      if (peer.attempts + 1 >= peer.maxAttempts) {
        await this.jobRepository.markDead(peer.id, message, attemptDurationMs);
        return;
      }
      const delaySeconds = calculateRetryBackoffSeconds(peer.attempts + 1);
      await this.jobRepository.markFailed(
        peer.id,
        message,
        new Date(Date.now() + delaySeconds * 1000),
        attemptDurationMs
      );
    } catch (settleError) {
      this.logger.error(
        `Could not record failure of drained peer ${peer.id}: ${settleError instanceof Error ? settleError.message : String(settleError)}`
      );
    }
  }

  /** Hands a peer back to the queue at once, with no attempt spent. */
  async release(peer: SyncJob, note: string): Promise<void> {
    try {
      await this.jobRepository.requeueWithoutPenalty(peer.id, note, new Date());
    } catch (error) {
      this.logger.error(
        `Could not release drained peer ${peer.id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
