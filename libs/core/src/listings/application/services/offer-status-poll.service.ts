/**
 * Offer Status Poll Service
 *
 * Owns the full orchestration policy for #447: poll Allegro until a record
 * stuck at `'validating'` reaches a terminal `OfferCreationStatus`. See
 * `docs/plans/implementation-plan-447-allegro-offer-poll-creation-status.md`.
 *
 * Two-counter model (§5.3):
 *   - `pollAttempt` (in payload): polling cadence (1..maxAttempts).
 *   - `sync_jobs.attempts` (runner-owned): transient HTTP retry per iteration,
 *     capped at `RUNNER_RETRY_BUDGET` per row (=3 — absorbs 1–2 blips).
 *
 * Schedules via `ISyncJobsService` (#718) — see its docblock for the
 * Redis-stream bypass rationale (queue path doesn't support delayed
 * delivery, so the poll job goes through the DB-backed `nextRunAt`).
 *
 * Bulk children (E2E-21): the create handler counts an accepted create
 * (`validating`) as a succeeded child, because the create job itself
 * succeeded. When this poller later terminalises that record as `failed`
 * (a validation rejection, POLL_TIMEOUT, a vanished offer), it reclassifies
 * the child on its batch so the batch counters and status match the
 * records' final outcome.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IOfferStatusPollService}
 * @see {@link ISyncJobsService} for the cross-context scheduling seam (#718)
 */

import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { OfferManagerPort, SmartClassificationReport } from '@openlinker/core/listings';
import {
  isOfferSmartClassificationReader,
  isOfferStatusReader,
  OFFER_CREATION_STATUS,
  OfferNotFoundOnMarketplaceException,
  OfferPollNotSupportedException,
  type OfferStatusReadResult,
} from '@openlinker/core/listings';
import {
  buildOfferRefreshSnapshotIdempotencyKey,
  ISyncJobsService,
  type MarketplaceOfferPollCreationStatusPayloadV1,
  type MarketplaceOfferRefreshSnapshotPayloadV1,
  OFFER_REFRESH_SNAPSHOT_DELAYS_SECONDS,
  SYNC_JOBS_SERVICE_TOKEN,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import {
  BULK_LISTING_PROGRESS_SERVICE_TOKEN,
  OFFER_CREATION_RECORD_REPOSITORY_TOKEN,
  OFFER_STATUS_SYNC_SERVICE_TOKEN,
} from '../../listings.tokens';
import type { OfferCreationRecord } from '../../domain/entities/offer-creation-record.entity';
import { OfferCreationRecordRepositoryPort } from '../../domain/ports/offer-creation-record-repository.port';
import {
  OFFER_CREATION_POLL_NOT_SUPPORTED_ERROR_CODE,
  OFFER_CREATION_POLL_TIMEOUT_ERROR_CODE,
  type OfferCreationError,
  type OfferCreationStatus,
} from '../../domain/types/offer-creation-record.types';
import type { IOfferStatusPollService } from '../interfaces/offer-status-poll.service.interface';
import { IBulkListingProgressService } from './bulk-listing-progress.service.interface';
import { IOfferStatusSyncService } from './offer-status-sync.service.interface';
import {
  OFFER_POLL_REVIEW_BUDGET_MS,
  OFFER_POLL_REVIEW_DELAY_SECONDS,
  OFFER_POLL_REVIEW_MAX_ATTEMPTS,
  offerPollDelaySeconds,
  resolveOfferPollCadence,
  type OfferPollCadenceConfig,
  type PollOnceInput,
  type PollOnceResult,
  type ScheduleFirstPollInput,
} from '../types/offer-status-poll.types';

const POLL_JOB_TYPE = 'marketplace.offer.pollCreationStatus';
const REFRESH_SNAPSHOT_JOB_TYPE = 'marketplace.offer.refreshSnapshot';

/**
 * Per-iteration runner-retry budget. The runner's transient-HTTP-blip cushion;
 * orthogonal to `pollAttempt`. Kept as a constant rather than env-tunable —
 * 3 is the right answer for any HTTP-poll-based job.
 */
const RUNNER_RETRY_BUDGET = 3;

@Injectable()
export class OfferStatusPollService implements IOfferStatusPollService {
  private readonly logger = new Logger(OfferStatusPollService.name);
  private readonly cadence: OfferPollCadenceConfig;

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(OFFER_CREATION_RECORD_REPOSITORY_TOKEN)
    private readonly offerCreationRecords: OfferCreationRecordRepositoryPort,
    @Inject(SYNC_JOBS_SERVICE_TOKEN)
    private readonly syncJobs: ISyncJobsService,
    @Inject(OFFER_STATUS_SYNC_SERVICE_TOKEN)
    private readonly offerStatusSync: IOfferStatusSyncService,
    @Inject(BULK_LISTING_PROGRESS_SERVICE_TOKEN)
    private readonly bulkProgress: IBulkListingProgressService,
    configService: ConfigService
  ) {
    this.cadence = resolveOfferPollCadence((key) => configService.get<number>(key));
  }

  async scheduleFirstPoll(input: ScheduleFirstPollInput): Promise<void> {
    await this.enqueuePoll({
      offerCreationRecordId: input.offerCreationRecordId,
      externalOfferId: input.externalOfferId,
      connectionId: input.connectionId,
      pollAttempt: 1,
    });
  }

  async pollOnce(input: PollOnceInput): Promise<PollOnceResult> {
    // Defensive: if the record already moved out of `'validating'` (e.g. an
    // operator dismissed it, or a parallel path completed it), no-op.
    const record = await this.offerCreationRecords.findById(input.offerCreationRecordId);
    if (!record) {
      this.logger.warn(
        `Poll iteration ${input.pollAttempt} found no record ${input.offerCreationRecordId} — dropping.`
      );
      return { outcome: 'ok' };
    }
    if (record.status !== 'validating') {
      this.logger.debug(
        `Poll iteration ${input.pollAttempt} sees record ${input.offerCreationRecordId} already at terminal '${record.status}' — no-op.`
      );
      // A runner retry of the iteration that failed the record lands here when
      // that iteration's batch reclassification threw after the record write.
      // Replay-safe, so re-running it is how that correction is not lost.
      if (record.status === OFFER_CREATION_STATUS.Failed) {
        await this.reclassifyBulkChildAsFailed(record);
      }
      return { outcome: 'ok' };
    }

    // Enforce poll-attempt cap. `pollAttempt > maxAttempts` is a forward
    // guard against payload manipulation; the next-iteration enqueue already
    // bails when iteration N would exceed the cap (see scheduleNext below).
    // A marketplace review may extend the budget (#4278); the cap here is the
    // absolute one, and `scheduleNext` applies the one that fits the read.
    const ceiling = this.cadence.maxAttempts + OFFER_POLL_REVIEW_MAX_ATTEMPTS;
    if (input.pollAttempt > ceiling) {
      await this.markFailedAtomically(
        record,
        `POLL_TIMEOUT after ${ceiling} attempts`,
        OFFER_CREATION_POLL_TIMEOUT_ERROR_CODE
      );
      // A validator that outran the poll budget may still activate the offer;
      // reconcile the live snapshot so the operator view isn't left stale (#1760).
      await this.scheduleSnapshotReconcile(
        input.connectionId,
        input.externalOfferId,
        record.internalVariantId
      );
      return { outcome: 'business_failure' };
    }

    // Resolve the adapter and ensure it implements OfferStatusReader.
    const adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
      input.connectionId,
      'OfferManager'
    );
    if (!isOfferStatusReader(adapter)) {
      const reason = new OfferPollNotSupportedException(input.connectionId);
      this.logger.error(reason.message);
      await this.markFailedAtomically(
        record,
        reason.message,
        OFFER_CREATION_POLL_NOT_SUPPORTED_ERROR_CODE
      );
      return { outcome: 'business_failure' };
    }

    // Hit the marketplace. 404 → terminal failure; transport errors propagate.
    let result: OfferStatusReadResult;
    let observedAt: Date;
    try {
      result = await adapter.getOfferStatus(input.externalOfferId);
      // Stamp the snapshot with when the marketplace was read, not when the
      // write happens — the freshness guard compares observation instants.
      observedAt = new Date();
    } catch (err) {
      if (err instanceof OfferNotFoundOnMarketplaceException) {
        await this.markFailedAtomically(record, err.message, 'OFFER_NOT_FOUND');
        return { outcome: 'business_failure' };
      }
      throw err;
    }

    // Terminal-vs-validating decision. See §5.1 of the implementation plan.
    const decision = this.decideTerminalState(result);
    if (decision.terminal) {
      await this.offerCreationRecords.updateStatus(
        input.offerCreationRecordId,
        decision.recordStatus,
        decision.errors
      );
      if (decision.recordStatus === OFFER_CREATION_STATUS.Failed) {
        await this.reclassifyBulkChildAsFailed(record);
      }

      // Smart classification readback (#737): when an offer transitions to
      // `active`, this is the canonical moment to read its classification
      // (offers can take seconds-to-minutes after create to be classified;
      // the create-time read in the worker handler often returns 404 for
      // offers that go through `validating`). Best-effort: failures log
      // and persist null. Smart-readback failure MUST NOT fail the poll
      // iteration (AC-7).
      if (decision.recordStatus === OFFER_CREATION_STATUS.Active) {
        await this.readAndPersistSmartClassification(
          adapter,
          input.externalOfferId,
          input.offerCreationRecordId
        );
        // The live status is already in hand from `getOfferStatus` above, so
        // persist it now (#2039). Before this, `validating → active` wrote no
        // snapshot at all and the offer waited for the hourly scan — while the
        // *draft* branch below did get a row, so the healthy offer looked less
        // synced than the rejected one. Scheduling a delayed re-read here would
        // only re-fetch what was just read.
        await this.recordObservedStatus(
          input.connectionId,
          input.externalOfferId,
          record.internalVariantId,
          result,
          observedAt
        );
      }

      // A clean `inactive` at poll time lands the record as `draft`, but
      // Allegro may still activate the offer after its async validation
      // finishes — reconcile the live snapshot so the operator view catches
      // that late activation without waiting for the hourly sync (#1760).
      if (decision.recordStatus === OFFER_CREATION_STATUS.Draft) {
        await this.scheduleSnapshotReconcile(
          input.connectionId,
          input.externalOfferId,
          record.internalVariantId
        );
      }

      return { outcome: decision.outcome };
    }

    // Still validating — schedule the next iteration if we haven't hit the cap.
    await this.scheduleNext(input, record, result.awaitingMarketplaceReview === true);
    return { outcome: 'ok' };
  }

  /** Map the marketplace observation (§5.1 plan) to a record-side decision. */
  private decideTerminalState(result: OfferStatusReadResult):
    | { terminal: false }
    | {
        terminal: true;
        recordStatus: OfferCreationStatus;
        errors: OfferCreationError[] | null;
        outcome: PollOnceResult['outcome'];
      } {
    switch (result.publicationStatus) {
      case 'active':
        return { terminal: true, recordStatus: OFFER_CREATION_STATUS.Active, errors: null, outcome: 'ok' };
      case 'activating':
      case 'inactivating':
        return { terminal: false };
      case 'inactive':
        if (result.validationErrors.length > 0) {
          return {
            terminal: true,
            recordStatus: OFFER_CREATION_STATUS.Failed,
            errors: result.validationErrors.map((v) => ({
              code: v.code,
              message: v.message,
              field: v.field,
            })),
            outcome: 'business_failure',
          };
        }
        return { terminal: true, recordStatus: OFFER_CREATION_STATUS.Draft, errors: null, outcome: 'ok' };
      case 'ended':
        return { terminal: true, recordStatus: OFFER_CREATION_STATUS.Draft, errors: null, outcome: 'ok' };
    }
  }

  private async scheduleNext(
    current: PollOnceInput,
    record: OfferCreationRecord,
    awaitingReview = false
  ): Promise<void> {
    // Entering a review moves the counter past the normal budget, so later polls
    // keep the review budget even when the marketplace stops reporting it.
    const nextAttempt = awaitingReview
      ? Math.max(current.pollAttempt + 1, this.cadence.maxAttempts + 1)
      : current.pollAttempt + 1;
    const inReviewBudget = awaitingReview || current.pollAttempt > this.cadence.maxAttempts;
    const cap = inReviewBudget
      ? this.cadence.maxAttempts + OFFER_POLL_REVIEW_MAX_ATTEMPTS
      : this.cadence.maxAttempts;
    if (nextAttempt > cap) {
      // We've exhausted the cadence budget. Mark the record failed with a
      // POLL_TIMEOUT code and don't enqueue another iteration.
      await this.markFailedAtomically(
        record,
        inReviewBudget
          ? `The marketplace did not finish reviewing offer ${current.externalOfferId} ` +
              `within ${OFFER_POLL_REVIEW_BUDGET_MS / 3_600_000} hours`
          : `The marketplace never finished validating offer ${current.externalOfferId} after ` +
              `${this.cadence.maxAttempts} poll iterations`,
        OFFER_CREATION_POLL_TIMEOUT_ERROR_CODE
      );
      this.logger.warn(
        `Poll cadence exhausted for record ${current.offerCreationRecordId} (offer ${current.externalOfferId}) — marked failed.`
      );
      // Reconcile the live snapshot after timeout: Allegro may activate the
      // offer after our poll budget lapses (#1760).
      await this.scheduleSnapshotReconcile(
        current.connectionId,
        current.externalOfferId,
        record.internalVariantId
      );
      return;
    }

    await this.enqueuePoll(
      {
        offerCreationRecordId: current.offerCreationRecordId,
        externalOfferId: current.externalOfferId,
        connectionId: current.connectionId,
        pollAttempt: nextAttempt,
      },
      awaitingReview ? OFFER_POLL_REVIEW_DELAY_SECONDS : undefined
    );
  }

  /**
   * Build the cadence-specific delay and the iteration-keyed sync-job row.
   * Used by both `scheduleFirstPoll` and the in-flight re-enqueue path.
   */
  private async enqueuePoll(input: PollOnceInput, delayOverrideSeconds?: number): Promise<void> {
    const delaySeconds = delayOverrideSeconds ?? this.computeDelaySeconds(input.pollAttempt);
    const runAfter = new Date(Date.now() + delaySeconds * 1000);

    const payload: MarketplaceOfferPollCreationStatusPayloadV1 = {
      schemaVersion: 1,
      offerCreationRecordId: input.offerCreationRecordId,
      externalOfferId: input.externalOfferId,
      pollAttempt: input.pollAttempt,
    };
    const idempotencyKey = `pollCreationStatus:${input.offerCreationRecordId}:${input.pollAttempt}`;

    await this.syncJobs.schedule({
      jobType: POLL_JOB_TYPE,
      connectionId: input.connectionId,
      payload: payload as unknown as Record<string, unknown>,
      idempotencyKey,
      maxAttempts: RUNNER_RETRY_BUDGET,
      runAfter,
    });

    this.logger.debug(
      `Scheduled poll iteration ${input.pollAttempt} for record ${input.offerCreationRecordId} ` +
        `at +${delaySeconds}s (offer ${input.externalOfferId}).`
    );
  }

  /**
   * Persist a status this iteration already read (#2039). Best-effort with the
   * same posture as {@link OfferStatusPollService.scheduleSnapshotReconcile}: a
   * snapshot write failure must not fail the poll iteration — the record is
   * already terminal, the offer exists on the marketplace, and the hourly
   * steady-state sync is the backstop.
   */
  private async recordObservedStatus(
    connectionId: string,
    externalOfferId: string,
    internalVariantId: string,
    observed: OfferStatusReadResult,
    observedAt: Date
  ): Promise<void> {
    try {
      await this.offerStatusSync.recordObservedStatus(
        connectionId,
        { externalOfferId, internalVariantId },
        {
          publicationStatus: observed.publicationStatus,
          validationMessages: observed.validationErrors.map((error) => error.message),
          observedAt,
        }
      );
    } catch (err) {
      this.logger.warn(
        `Failed to persist observed status for offer ${externalOfferId}: ${(err as Error).message}`
      );
    }
  }

  /**
   * Schedule the first post-terminal snapshot reconcile (#1760): a delayed
   * `marketplace.offer.refreshSnapshot` job that re-reads the live publication
   * status so a late Allegro activation surfaces on the operator view before
   * the hourly steady-state sync. Attempt 1; the worker handler bounds the
   * follow-up attempts. Fire-and-forget relative to the poll outcome — a
   * scheduling failure must not fail the poll iteration.
   */
  private async scheduleSnapshotReconcile(
    connectionId: string,
    externalOfferId: string,
    internalVariantId: string
  ): Promise<void> {
    const attempt = 1;
    const delaySeconds = OFFER_REFRESH_SNAPSHOT_DELAYS_SECONDS[attempt - 1];
    // One id per reconcile chain (#2039). `sync_jobs.idempotencyKey` is globally
    // unique with no TTL, so the pre-#2039 offer-id-scoped key let one offer
    // receive only ever ONE attempt-1 reconcile: a second connection listing the
    // same id, a re-create, or a retry wave found its schedule silently deduped
    // against a long-dead job. At-most-one chain per terminalisation is already
    // guaranteed upstream by the record state machine (`pollOnce` no-ops once the
    // record leaves `validating`), so the key does not need to carry that duty.
    const reconcileId = randomUUID();
    const payload: MarketplaceOfferRefreshSnapshotPayloadV1 = {
      schemaVersion: 1,
      externalOfferId,
      internalVariantId,
      attempt,
      reconcileId,
    };
    try {
      await this.syncJobs.schedule({
        jobType: REFRESH_SNAPSHOT_JOB_TYPE,
        connectionId,
        payload: payload as unknown as Record<string, unknown>,
        idempotencyKey: buildOfferRefreshSnapshotIdempotencyKey({
          connectionId,
          externalOfferId,
          attempt,
          reconcileId,
        }),
        maxAttempts: RUNNER_RETRY_BUDGET,
        runAfter: new Date(Date.now() + delaySeconds * 1000),
      });
      this.logger.debug(
        `Scheduled snapshot reconcile attempt ${attempt} for offer ${externalOfferId} at +${delaySeconds}s.`
      );
    } catch (err) {
      this.logger.warn(
        `Failed to schedule snapshot reconcile for offer ${externalOfferId}: ${(err as Error).message}`
      );
    }
  }

  /** See `offerPollDelaySeconds`; the worst-case budget sums the same delays. */
  private computeDelaySeconds(pollAttempt: number): number {
    return offerPollDelaySeconds(this.cadence, pollAttempt);
  }

  /**
   * Smart classification readback on `validating → active` transition (#737).
   *
   * Best-effort: capability check, swallow errors, persist `null` on failure.
   * Never throws — Smart-readback failure must not fail the poll iteration
   * (AC-7).
   */
  private async readAndPersistSmartClassification(
    adapter: OfferManagerPort,
    externalOfferId: string,
    offerCreationRecordId: string
  ): Promise<void> {
    if (!isOfferSmartClassificationReader(adapter)) {
      return;
    }
    let report: SmartClassificationReport | null = null;
    try {
      report = await adapter.getOfferSmartClassification(externalOfferId);
    } catch (err) {
      this.logger.warn(
        `Smart classification readback failed for offer ${externalOfferId} during poll: ${(err as Error).message}`
      );
    }
    await this.offerCreationRecords.updateClassificationReport(offerCreationRecordId, report);
  }

  /**
   * Atomic record update: status='failed' + a single structured error. We
   * use `updateStatus` which already supports the `(status, errors)` write
   * in one repo call — so a crash between two writes is impossible. A bulk
   * child is then reclassified on its batch.
   */
  private async markFailedAtomically(
    record: OfferCreationRecord,
    message: string,
    code: string
  ): Promise<void> {
    const error: OfferCreationError = { code, message };
    await this.offerCreationRecords.updateStatus(record.id, OFFER_CREATION_STATUS.Failed, [error]);
    await this.reclassifyBulkChildAsFailed(record);
  }

  /**
   * Count a bulk child whose record just terminalised as `failed` as failed
   * on its batch (E2E-21). Runs AFTER the record write so the record - the
   * source of truth - never waits on batch bookkeeping. Deliberately not
   * swallowed: a throw fails this iteration, and the runner's retry reaches
   * the non-`validating` branch of `pollOnce`, which re-runs it. Replay-safe
   * by construction (`reclassifyChildAsFailed` is gated on the advancement
   * row), so that retry can never double-adjust.
   */
  private async reclassifyBulkChildAsFailed(record: OfferCreationRecord): Promise<void> {
    if (!record.bulkBatchId) return;
    await this.bulkProgress.reclassifyChildAsFailed(record.bulkBatchId, record.id);
  }
}
