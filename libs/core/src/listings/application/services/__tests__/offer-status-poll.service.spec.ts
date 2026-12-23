/**
 * Offer Status Poll Service Tests
 *
 * Covers the §5.1 mapping table, re-enqueue cadence, max-attempts cutoff,
 * exception mapping, and terminal-state no-op for the offer-creation poller
 * (#447). The Allegro adapter contract is exercised separately in
 * `allegro-offer-manager.adapter.spec.ts`.
 *
 * @module libs/core/src/listings/application/services/__tests__
 */
import type { ConfigService } from '@nestjs/config';

import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { OfferManagerPort, OfferStatusReadResult } from '@openlinker/core/listings';
import { OfferNotFoundOnMarketplaceException } from '@openlinker/core/listings';
import {
  OFFER_POLL_REVIEW_DELAY_SECONDS,
  OFFER_POLL_REVIEW_MAX_ATTEMPTS,
  type PollOnceInput,
} from '../../types/offer-status-poll.types';
import type { ISyncJobsService } from '@openlinker/core/sync';

import { OfferCreationRecord } from '../../../domain/entities/offer-creation-record.entity';
import type { OfferCreationRecordRepositoryPort } from '../../../domain/ports/offer-creation-record-repository.port';
import type { IBulkListingProgressService } from '../bulk-listing-progress.service.interface';
import { OfferStatusPollService } from '../offer-status-poll.service';
import type { IOfferStatusSyncService } from '../offer-status-sync.service.interface';

const RECORD_ID = 'record-447';
const EXTERNAL_OFFER_ID = '7781562863';
const CONNECTION_ID = 'conn-allegro-1';
const BATCH_ID = 'batch-e2e-21';

function makeRecord(
  status: 'validating' | 'active' | 'draft' | 'failed' | 'pending',
  bulkBatchId: string | null = null
): OfferCreationRecord {
  return new OfferCreationRecord(
    RECORD_ID,
    'ol_variant_x',
    CONNECTION_ID,
    EXTERNAL_OFFER_ID,
    status,
    null,
    false,
    new Date('2026-05-01T12:00:00Z'),
    new Date('2026-05-01T12:00:00Z'),
    null,
    bulkBatchId
  );
}

function statusReader(result: OfferStatusReadResult | (() => never)): OfferManagerPort {
  return {
    updateOfferQuantity: jest.fn(),
    getOfferStatus:
      typeof result === 'function' ? jest.fn(result) : jest.fn().mockResolvedValue(result),
  } as unknown as OfferManagerPort;
}

/**
 * Variant of `statusReader` whose adapter also implements
 * `OfferSmartClassificationReader`. Used by the Smart-readback hook tests.
 */
function statusAndSmartReader(
  status: OfferStatusReadResult,
  smart: { result: unknown } | { error: Error }
): OfferManagerPort {
  return {
    updateOfferQuantity: jest.fn(),
    getOfferStatus: jest.fn().mockResolvedValue(status),
    getOfferSmartClassification:
      'error' in smart
        ? jest.fn().mockRejectedValue(smart.error)
        : jest.fn().mockResolvedValue(smart.result),
  } as unknown as OfferManagerPort;
}

describe('OfferStatusPollService', () => {
  let service: OfferStatusPollService;
  let integrations: jest.Mocked<IIntegrationsService>;
  let records: jest.Mocked<OfferCreationRecordRepositoryPort>;
  // Only the products-of-sync method the SUT actually calls — tight Pick<>
  // mock surface per #718 review.
  let syncJobs: jest.Mocked<Pick<ISyncJobsService, 'schedule'>>;
  let statusSync: jest.Mocked<Pick<IOfferStatusSyncService, 'recordObservedStatus'>>;
  let bulkProgress: jest.Mocked<Pick<IBulkListingProgressService, 'reclassifyChildAsFailed'>>;
  let configService: jest.Mocked<ConfigService>;

  beforeEach(() => {
    integrations = {
      getCapabilityAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
      getAdapter: jest.fn(),
      resolveAdapterMetadata: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    records = {
      create: jest.fn(),
      findById: jest.fn().mockResolvedValue(makeRecord('validating')),
      findLatestByVariantAndConnection: jest.fn(),
      findByExternalOfferIdAndConnectionId: jest.fn(),
      updateStatus: jest.fn().mockImplementation(() => Promise.resolve(makeRecord('active'))),
      updateExternalOfferId: jest.fn(),
      updateExternalIdAndStatus: jest.fn(),
      markFailedIfPending: jest.fn(),
      findByBulkBatchId: jest.fn(),
      updateClassificationReport: jest.fn(),
      resetForRetry: jest.fn(),
      deleteById: jest.fn(),
    };

    syncJobs = {
      schedule: jest.fn().mockResolvedValue({}),
    };

    configService = {
      get: jest.fn().mockImplementation((key: string) => {
        switch (key) {
          case 'OL_ALLEGRO_OFFER_POLL_INITIAL_DELAY_SECONDS':
            return 5;
          case 'OL_ALLEGRO_OFFER_POLL_BACKOFF_MULTIPLIER':
            return 2;
          case 'OL_ALLEGRO_OFFER_POLL_MAX_DELAY_SECONDS':
            return 60;
          case 'OL_ALLEGRO_OFFER_POLL_MAX_ATTEMPTS':
            return 12;
          default:
            return undefined;
        }
      }),
    } as unknown as jest.Mocked<ConfigService>;

    statusSync = { recordObservedStatus: jest.fn().mockResolvedValue(undefined) };
    bulkProgress = { reclassifyChildAsFailed: jest.fn().mockResolvedValue(null) };

    service = new OfferStatusPollService(
      integrations,
      records,
      syncJobs as unknown as ISyncJobsService,
      statusSync as unknown as IOfferStatusSyncService,
      bulkProgress as unknown as IBulkListingProgressService,
      configService
    );
  });

  describe('scheduleFirstPoll', () => {
    it('enqueues iteration #1 with the initial-delay nextRunAt and the right idempotency key', async () => {
      const before = Date.now();

      await service.scheduleFirstPoll({
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
      });

      const [input] = syncJobs.schedule.mock.calls[0];
      expect(input).toMatchObject({
        jobType: 'marketplace.offer.pollCreationStatus',
        connectionId: CONNECTION_ID,
        idempotencyKey: `pollCreationStatus:${RECORD_ID}:1`,
        maxAttempts: 3,
      });
      expect(input.payload).toEqual({
        schemaVersion: 1,
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        pollAttempt: 1,
      });
      expect(input.runAfter).toBeInstanceOf(Date);
      const delayMs = input.runAfter.getTime() - before;
      // Initial delay = 5s; allow some slack for test scheduling.
      expect(delayMs).toBeGreaterThanOrEqual(4_900);
      expect(delayMs).toBeLessThanOrEqual(5_500);
    });
  });

  describe('pollOnce — terminal mapping (§5.1)', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }

    /** Scheduled jobs of one type — assertions stay job-type-specific (#2039). */
    function scheduledCallsOfType(jobType: string): unknown[] {
      return syncJobs.schedule.mock.calls.filter(
        ([arg]) => (arg as { jobType: string }).jobType === jobType
      );
    }
    const scheduledPollCalls = (): unknown[] =>
      scheduledCallsOfType('marketplace.offer.pollCreationStatus');
    const scheduledRefreshCalls = (): unknown[] =>
      scheduledCallsOfType('marketplace.offer.refreshSnapshot');

    it('ACTIVE → record.status=active, outcome=ok, no re-enqueue', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'active', validationErrors: [] }),
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'active', null);
      // Narrowed to the poll job type (#2039): a blanket `not.toHaveBeenCalled`
      // here pinned "the active terminal schedules nothing at all" as expected,
      // which is the very gap this issue closes. Only the poll re-enqueue must
      // be absent on a terminal state.
      expect(scheduledPollCalls()).toHaveLength(0);
    });

    it('ACTIVE → persists the in-hand status as a snapshot instead of scheduling a re-read (#2039)', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'active', validationErrors: [] }),
      );

      await service.pollOnce(pollInput());

      expect(statusSync.recordObservedStatus).toHaveBeenCalledWith(
        CONNECTION_ID,
        { externalOfferId: EXTERNAL_OFFER_ID, internalVariantId: 'ol_variant_x' },
        { publicationStatus: 'active', validationMessages: [], observedAt: expect.any(Date) },
      );
      // No delayed re-read of what was just read.
      expect(scheduledRefreshCalls()).toHaveLength(0);
    });

    it('ACTIVE → a failed snapshot write does not fail the poll iteration (#2039)', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'active', validationErrors: [] }),
      );
      statusSync.recordObservedStatus.mockRejectedValue(new Error('db down'));

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'active', null);
    });

    it('a clean inactive (draft) keeps its reconcile ladder and writes no snapshot itself', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'inactive', validationErrors: [] }),
      );
      records.updateStatus.mockResolvedValue(makeRecord('draft'));

      await service.pollOnce(pollInput());

      expect(statusSync.recordObservedStatus).not.toHaveBeenCalled();
      expect(scheduledRefreshCalls()).toHaveLength(1);
    });

    it('ACTIVATING → no record write, re-enqueues iteration 2 with backoff', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] }),
      );
      const before = Date.now();

      const result = await service.pollOnce(pollInput(1));

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).not.toHaveBeenCalled();
      const [input] = syncJobs.schedule.mock.calls[0];
      expect(input.idempotencyKey).toBe(`pollCreationStatus:${RECORD_ID}:2`);
      expect((input.payload as { pollAttempt: number }).pollAttempt).toBe(2);
      // Iteration 2 delay = 5 * 2 = 10s
      const delayMs = input.runAfter.getTime() - before;
      expect(delayMs).toBeGreaterThanOrEqual(9_500);
      expect(delayMs).toBeLessThanOrEqual(10_500);
    });

    it('INACTIVATING → re-enqueues (same as ACTIVATING)', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'inactivating', validationErrors: [] }),
      );

      const result = await service.pollOnce(pollInput(1));

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).not.toHaveBeenCalled();
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
    });

    it('INACTIVE without errors → record.status=draft, outcome=ok', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'inactive', validationErrors: [] }),
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'draft', null);
      // No further creation poll is enqueued, but a post-terminal snapshot
      // reconcile is scheduled to catch a late Allegro activation (#1760).
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule).toHaveBeenCalledWith(
        expect.objectContaining({ jobType: 'marketplace.offer.refreshSnapshot' }),
      );
    });

    it('INACTIVE with errors → record.status=failed (with errors), outcome=business_failure', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({
          publicationStatus: 'inactive',
          validationErrors: [
            { code: 'TOO_LONG', message: 'name is too long', field: 'name' },
            { code: 'MISSING', message: 'EAN required', field: undefined },
          ],
        }),
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('business_failure');
      const [recordId, status, errors] = records.updateStatus.mock.calls[0];
      expect(recordId).toBe(RECORD_ID);
      expect(status).toBe('failed');
      expect(errors).toEqual([
        { code: 'TOO_LONG', message: 'name is too long', field: 'name' },
        { code: 'MISSING', message: 'EAN required', field: undefined },
      ]);
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('ENDED → record.status=draft, outcome=ok', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'ended', validationErrors: [] }),
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'draft', null);
    });
  });

  describe('pollOnce — exception paths', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }

    it('OfferNotFoundOnMarketplaceException → record.status=failed, OFFER_NOT_FOUND', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader(() => {
          throw new OfferNotFoundOnMarketplaceException(EXTERNAL_OFFER_ID, CONNECTION_ID);
        }),
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('business_failure');
      const [recordId, status, errors] = records.updateStatus.mock.calls[0];
      expect(recordId).toBe(RECORD_ID);
      expect(status).toBe('failed');
      expect(errors?.[0]).toMatchObject({ code: 'OFFER_NOT_FOUND' });
    });

    it('adapter without OfferStatusReader → record.status=failed, OFFER_POLL_NOT_SUPPORTED', async () => {
      // Adapter has no `getOfferStatus`
      integrations.getCapabilityAdapter.mockResolvedValue({
        updateOfferQuantity: jest.fn(),
      } as unknown as OfferManagerPort);

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('business_failure');
      const [recordId, status, errors] = records.updateStatus.mock.calls[0];
      expect(recordId).toBe(RECORD_ID);
      expect(status).toBe('failed');
      expect(errors?.[0]).toMatchObject({ code: 'OFFER_POLL_NOT_SUPPORTED' });
    });

    it('transient HTTP error → propagates (runner-level retry handles it)', async () => {
      const httpErr = new Error('ECONNRESET');
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader(() => {
          throw httpErr;
        }),
      );

      await expect(service.pollOnce(pollInput())).rejects.toBe(httpErr);
      expect(records.updateStatus).not.toHaveBeenCalled();
    });
  });

  describe('pollOnce — cap & no-op guards', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }

    it('record already at terminal state → no-op + outcome=ok', async () => {
      records.findById.mockResolvedValueOnce(makeRecord('active'));

      const result = await service.pollOnce(pollInput(3));

      expect(result.outcome).toBe('ok');
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(records.updateStatus).not.toHaveBeenCalled();
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('record vanished → drops gracefully + outcome=ok', async () => {
      records.findById.mockResolvedValueOnce(null);

      const result = await service.pollOnce(pollInput(2));

      expect(result.outcome).toBe('ok');
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('next iteration would exceed maxAttempts → marks failed with POLL_TIMEOUT', async () => {
      // Iteration 12 (the cap) sees ACTIVATING — service must NOT re-enqueue
      // iteration 13. Instead it writes POLL_TIMEOUT.
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] }),
      );

      const result = await service.pollOnce(pollInput(12));

      expect(result.outcome).toBe('ok');
      const [recordId, status, errors] = records.updateStatus.mock.calls[0];
      expect(recordId).toBe(RECORD_ID);
      expect(status).toBe('failed');
      expect(errors?.[0]).toMatchObject({ code: 'POLL_TIMEOUT' });
      expect(errors?.[0].message).not.toContain('Allegro');
      // No iteration-13 poll is enqueued; only a post-terminal snapshot
      // reconcile is scheduled (#1760). Assert no further poll job specifically.
      const scheduledJobTypes = syncJobs.schedule.mock.calls.map(([arg]) => arg.jobType);
      expect(scheduledJobTypes).not.toContain('marketplace.offer.pollCreationStatus');
      expect(scheduledJobTypes).toContain('marketplace.offer.refreshSnapshot');
    });

    it('pollAttempt past the absolute ceiling on entry (forward guard) → POLL_TIMEOUT, no marketplace call', async () => {
      // Defensive: payload-level overshoot is treated as terminal without
      // hitting the marketplace. The ceiling includes a review's budget.
      const result = await service.pollOnce(pollInput(12 + OFFER_POLL_REVIEW_MAX_ATTEMPTS + 1));

      expect(result.outcome).toBe('business_failure');
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(records.updateStatus).toHaveBeenCalledWith(
        RECORD_ID,
        'failed',
        [{ code: 'POLL_TIMEOUT', message: expect.stringContaining('POLL_TIMEOUT') }],
      );
    });

  });

  describe('pollOnce — Smart classification readback hook (#737)', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }

    it('reads and persists Smart report on validating→active transition', async () => {
      const report = { fulfilled: true, conditions: [] };
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusAndSmartReader(
          { publicationStatus: 'active', validationErrors: [] },
          { result: report }
        )
      );

      await service.pollOnce(pollInput());

      expect(records.updateClassificationReport).toHaveBeenCalledWith(RECORD_ID, report);
    });

    it('persists null when Smart readback fails (best-effort, AC-7)', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusAndSmartReader(
          { publicationStatus: 'active', validationErrors: [] },
          { error: new Error('Allegro 500') }
        )
      );

      const result = await service.pollOnce(pollInput());

      // Poll iteration MUST still succeed
      expect(result.outcome).toBe('ok');
      expect(records.updateClassificationReport).toHaveBeenCalledWith(RECORD_ID, null);
    });

    it('does NOT call Smart readback on non-active terminal transitions', async () => {
      // INACTIVE+errors → failed; Smart is meaningless here
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusAndSmartReader(
          {
            publicationStatus: 'inactive',
            validationErrors: [{ code: 'X', message: 'y', field: 'z' }],
          },
          { result: { fulfilled: true, conditions: [] } }
        )
      );

      await service.pollOnce(pollInput());

      expect(records.updateClassificationReport).not.toHaveBeenCalled();
    });

    it('skips Smart readback when adapter lacks the capability', async () => {
      // status-only adapter — no getOfferSmartClassification method
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'active', validationErrors: [] })
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'active', null);
      expect(records.updateClassificationReport).not.toHaveBeenCalled();
    });
  });

  describe('pollOnce — marketplace review (#4278)', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }
    const underReview = (): OfferManagerPort =>
      statusReader({
        publicationStatus: 'activating',
        validationErrors: [],
        awaitingMarketplaceReview: true,
      });

    it('should keep waiting past the normal budget, at the slow pace, while the marketplace reviews', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(underReview());
      const before = Date.now();

      const result = await service.pollOnce(pollInput(12));

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).not.toHaveBeenCalled();
      const [input] = syncJobs.schedule.mock.calls[0];
      expect(input.jobType).toBe('marketplace.offer.pollCreationStatus');
      const delayMs = input.runAfter.getTime() - before;
      expect(delayMs).toBeGreaterThanOrEqual(OFFER_POLL_REVIEW_DELAY_SECONDS * 1000 - 500);
      expect(delayMs).toBeLessThanOrEqual(OFFER_POLL_REVIEW_DELAY_SECONDS * 1000 + 500);
    });

    it('should carry the review budget to later polls when the review starts before the normal budget ends', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(underReview());

      await service.pollOnce(pollInput(2));

      const [input] = syncJobs.schedule.mock.calls[0];
      expect(input.payload).toMatchObject({ pollAttempt: 13 });
      syncJobs.schedule.mockClear();
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] })
      );

      await service.pollOnce(pollInput(4));

      expect(records.updateStatus).not.toHaveBeenCalled();
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
    });

    it('should time the create out once the review budget is spent', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(underReview());

      await service.pollOnce(pollInput(12 + OFFER_POLL_REVIEW_MAX_ATTEMPTS));

      const [, status, errors] = records.updateStatus.mock.calls[0];
      expect(status).toBe('failed');
      expect(errors?.[0]).toMatchObject({
        code: 'POLL_TIMEOUT',
        message: expect.stringContaining('did not finish reviewing'),
      });
    });

    it('should keep the review budget once the review is over and the offer is still being created', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] })
      );

      const result = await service.pollOnce(pollInput(20));

      expect(result.outcome).toBe('ok');
      expect(records.updateStatus).not.toHaveBeenCalled();
      const [input] = syncJobs.schedule.mock.calls[0];
      expect(input.jobType).toBe('marketplace.offer.pollCreationStatus');
      expect(input.payload).toMatchObject({ pollAttempt: 21 });
    });

    it('should time a reviewed record out once the whole review budget is spent', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] })
      );

      await service.pollOnce(pollInput(12 + OFFER_POLL_REVIEW_MAX_ATTEMPTS));

      const [, status, errors] = records.updateStatus.mock.calls[0];
      expect(status).toBe('failed');
      expect(errors?.[0]).toMatchObject({ code: 'POLL_TIMEOUT' });
    });

    it('should land the record active once the reviewed offer goes live', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'active', validationErrors: [] })
      );

      await service.pollOnce(pollInput(40));

      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'active', null);
    });
  });

  describe('pollOnce — cadence cap (final)', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }

    it('cadence caps at maxDelaySeconds for high pollAttempts', async () => {
      // Iteration 5: 5 * 2^4 = 80s, capped to 60s.
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] }),
      );
      const before = Date.now();

      await service.pollOnce(pollInput(5));

      const [input] = syncJobs.schedule.mock.calls[0];
      const delayMs = input.runAfter.getTime() - before;
      // Iteration 6 delay = min(5 * 2^5, 60) = min(160, 60) = 60s
      expect(delayMs).toBeGreaterThanOrEqual(59_500);
      expect(delayMs).toBeLessThanOrEqual(60_500);
    });
  });
  describe('pollOnce — bulk child reclassification (E2E-21)', () => {
    function pollInput(pollAttempt = 1): PollOnceInput {
      return {
        offerCreationRecordId: RECORD_ID,
        externalOfferId: EXTERNAL_OFFER_ID,
        connectionId: CONNECTION_ID,
        pollAttempt,
      };
    }

    beforeEach(() => {
      records.findById.mockResolvedValue(makeRecord('validating', BATCH_ID));
    });

    it('should reclassify the batch child as failed when Allegro rejects the offer after the create was counted', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({
          publicationStatus: 'inactive',
          validationErrors: [{ code: 'E1', message: 'Parameter missing' }],
        })
      );

      const result = await service.pollOnce(pollInput());

      expect(result.outcome).toBe('business_failure');
      expect(records.updateStatus).toHaveBeenCalledWith(RECORD_ID, 'failed', expect.any(Array));
      expect(bulkProgress.reclassifyChildAsFailed).toHaveBeenCalledWith(BATCH_ID, RECORD_ID);
      // Record first, batch bookkeeping second: the record is the source of truth.
      expect(records.updateStatus.mock.invocationCallOrder[0]).toBeLessThan(
        bulkProgress.reclassifyChildAsFailed.mock.invocationCallOrder[0]
      );
    });

    it('should reclassify the batch child as failed when the poll budget runs out (POLL_TIMEOUT)', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'activating', validationErrors: [] })
      );

      await service.pollOnce(pollInput(12));

      expect(records.updateStatus.mock.calls[0][2]?.[0]).toMatchObject({ code: 'POLL_TIMEOUT' });
      expect(bulkProgress.reclassifyChildAsFailed).toHaveBeenCalledWith(BATCH_ID, RECORD_ID);
    });

    it('should reclassify the batch child as failed when the forward guard times the record out', async () => {
      await service.pollOnce(pollInput(12 + OFFER_POLL_REVIEW_MAX_ATTEMPTS + 1));

      expect(bulkProgress.reclassifyChildAsFailed).toHaveBeenCalledWith(BATCH_ID, RECORD_ID);
    });

    it('should reclassify the batch child as failed when the offer vanished on the marketplace', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader(() => {
          throw new OfferNotFoundOnMarketplaceException(EXTERNAL_OFFER_ID, CONNECTION_ID);
        })
      );

      await service.pollOnce(pollInput());

      expect(bulkProgress.reclassifyChildAsFailed).toHaveBeenCalledWith(BATCH_ID, RECORD_ID);
    });

    it('should not touch the batch when the offer goes active', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'active', validationErrors: [] })
      );

      await service.pollOnce(pollInput());

      expect(bulkProgress.reclassifyChildAsFailed).not.toHaveBeenCalled();
    });

    it('should not touch the batch when the offer lands as a clean draft', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({ publicationStatus: 'inactive', validationErrors: [] })
      );

      await service.pollOnce(pollInput());

      expect(bulkProgress.reclassifyChildAsFailed).not.toHaveBeenCalled();
    });

    it('should not touch any batch when a single-offer record fails', async () => {
      records.findById.mockResolvedValue(makeRecord('validating'));
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({
          publicationStatus: 'inactive',
          validationErrors: [{ code: 'E1', message: 'Parameter missing' }],
        })
      );

      await service.pollOnce(pollInput());

      expect(bulkProgress.reclassifyChildAsFailed).not.toHaveBeenCalled();
    });

    it('should propagate a reclassification failure so the runner retries the iteration', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue(
        statusReader({
          publicationStatus: 'inactive',
          validationErrors: [{ code: 'E1', message: 'Parameter missing' }],
        })
      );
      bulkProgress.reclassifyChildAsFailed.mockRejectedValueOnce(new Error('db down'));

      await expect(service.pollOnce(pollInput())).rejects.toThrow('db down');
    });

    it('should re-run the reclassification when a retried iteration finds the record already failed', async () => {
      records.findById.mockResolvedValue(makeRecord('failed', BATCH_ID));

      const result = await service.pollOnce(pollInput(4));

      expect(result.outcome).toBe('ok');
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(records.updateStatus).not.toHaveBeenCalled();
      expect(bulkProgress.reclassifyChildAsFailed).toHaveBeenCalledWith(BATCH_ID, RECORD_ID);
    });

    it('should not reclassify when a retried iteration finds the record active', async () => {
      records.findById.mockResolvedValue(makeRecord('active', BATCH_ID));

      await service.pollOnce(pollInput(4));

      expect(bulkProgress.reclassifyChildAsFailed).not.toHaveBeenCalled();
    });
  });
});
