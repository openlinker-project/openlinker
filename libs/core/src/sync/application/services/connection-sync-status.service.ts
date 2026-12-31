/**
 * Connection Sync Status Service
 *
 * The per-connection sync-status read (#2615): how much work is queued for one
 * connection, whether that queue is converging, and when the connection's sync
 * state last moved. Read-only.
 *
 * It lives in `sync` rather than in a third trust context because every input
 * belongs to `sync` already - `sync_jobs`, `connection_cursors` and the pure
 * backlog rule. `analytics-trust` and `catalog-trust` exist because they
 * compose FOREIGN contexts that no single owner could answer for; a wrapper
 * context here would add a hop and own nothing.
 *
 * It resolves no adapter and makes no outbound call. That is a requirement, not
 * an optimisation: the diagnostics must answer precisely when the shop does
 * not, so nothing on this path may depend on the shop being reachable.
 *
 * All policy lives in the pure domain service, so this class only reads and
 * assembles.
 *
 * @module libs/core/src/sync/application/services
 * @implements {IConnectionSyncStatusService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { SYNC_CURSORS_SERVICE_TOKEN, SYNC_JOB_REPOSITORY_TOKEN } from '../../sync.tokens';
import { SyncJobRepositoryPort } from '../../domain/ports/sync-job-repository.port';
import { ISyncCursorsService } from './sync-cursors.service.interface';
import type {
  ConnectionSyncStatus,
  OrderImportStatus,
  OrderStartStatus,
} from '../../domain/types/connection-sync-status.types';
import {
  ORDER_SYNC_START_CURSOR_KEY,
  ORDER_SYNC_STARTED_CURSOR_KEY,
  ORDERS_PLACED_FROM_CURSOR_KEY,
  parseOrderSyncStart,
  parseOrdersPlacedFrom,
  parseOrderSyncStarted,
  type OrderSyncStart,
} from '../../domain/types/order-sync-start.types';

const ORDER_IMPORT_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const ORDER_IMPORT_HISTORY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
import {
  BACKLOG_ALERT_HORIZON_MS,
  BACKLOG_HISTORY_WINDOW_MS,
  BACKLOG_OBSERVATION_WINDOW_MS,
} from '../../domain/types/connection-sync-status.types';
import { ORDER_FEED_SEEDED_AT_SUFFIX } from '../../domain/types/order-feed-seed-cursor.types';
import { deriveBacklogSignal } from '../../domain/domain-services/connection-backlog.domain-service';
import type { IConnectionSyncStatusService } from './connection-sync-status.service.interface';

@Injectable()
export class ConnectionSyncStatusService implements IConnectionSyncStatusService {
  private readonly logger = new Logger(ConnectionSyncStatusService.name);

  constructor(
    @Inject(SYNC_JOB_REPOSITORY_TOKEN)
    private readonly jobRepository: SyncJobRepositoryPort,
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly cursors: ISyncCursorsService
  ) {}

  async getConnectionSyncStatus(connectionId: string): Promise<ConnectionSyncStatus> {
    const now = new Date();
    const windowStart = new Date(now.getTime() - BACKLOG_OBSERVATION_WINDOW_MS);
    const historyStart = new Date(now.getTime() - BACKLOG_HISTORY_WINDOW_MS);

    const [stats, lastCursorAdvanceAt, orderSyncStartedAt, orderImport, orderStart, placedFrom] =
      await Promise.all([
        this.readStatsSafely(connectionId, windowStart, historyStart, now),
        this.readCursorSafely(connectionId),
        this.readOrderSyncStartSafely(connectionId),
        this.readOrderImportSafely(connectionId, now),
        this.readOrderStartSafely(connectionId),
        this.readOrdersPlacedFromSafely(connectionId),
      ]);

    if (stats === null) {
      // 'unknown', never a healthy-looking zero. A read failure is an
      // infrastructure fact and must not be dressed up as an empty queue,
      // which would tell the operator the opposite of the truth.
      return {
        connectionId,
        generatedAt: now,
        status: 'unknown',
        alerting: false,
        queuedCount: 0,
        deferredCount: 0,
        runningCount: 0,
        deadCount: 0,
        deadInWindow: 0,
        lastSucceededAt: null,
        arrivalRatePerHour: 0,
        drainRatePerHour: 0,
        alertThresholdJobs: 0,
        estimatedClearanceMs: null,
        oldestQueuedWaitMs: null,
        averageAttemptDurationMs: null,
        attemptDurationSampleSize: 0,
        lastCursorAdvanceAt,
        orderSyncStartedAt,
        orderImport,
        orderStart,
        ordersPlacedFrom: placedFrom,
        observationWindowMs: BACKLOG_OBSERVATION_WINDOW_MS,
        alertHorizonMs: BACKLOG_ALERT_HORIZON_MS,
        historyWindowMs: BACKLOG_HISTORY_WINDOW_MS,
      };
    }

    const signal = deriveBacklogSignal(
      stats,
      now,
      BACKLOG_OBSERVATION_WINDOW_MS,
      BACKLOG_ALERT_HORIZON_MS
    );

    return {
      connectionId,
      generatedAt: now,
      status: signal.status,
      alerting: signal.status === 'backlogged',
      queuedCount: stats.queuedCount,
      deferredCount: stats.deferredCount,
      runningCount: stats.runningCount,
      deadCount: stats.deadCount,
      deadInWindow: stats.deadInWindow,
      lastSucceededAt: stats.lastSucceededAt,
      arrivalRatePerHour: signal.arrivalRatePerHour,
      drainRatePerHour: signal.drainRatePerHour,
      alertThresholdJobs: signal.alertThresholdJobs,
      estimatedClearanceMs: signal.estimatedClearanceMs,
      oldestQueuedWaitMs: signal.oldestQueuedWaitMs,
      averageAttemptDurationMs: stats.averageAttemptDurationMs,
      attemptDurationSampleSize: stats.attemptDurationSampleSize,
      lastCursorAdvanceAt,
      orderSyncStartedAt,
      orderImport,
      orderStart,
      ordersPlacedFrom: placedFrom,
      observationWindowMs: BACKLOG_OBSERVATION_WINDOW_MS,
      alertHorizonMs: BACKLOG_ALERT_HORIZON_MS,
      historyWindowMs: BACKLOG_HISTORY_WINDOW_MS,
    };
  }

  private async readStatsSafely(
    connectionId: string,
    windowStart: Date,
    historyStart: Date,
    now: Date
  ): Promise<Awaited<ReturnType<SyncJobRepositoryPort['getConnectionBacklogStats']>> | null> {
    try {
      return await this.jobRepository.getConnectionBacklogStats(
        connectionId,
        windowStart,
        historyStart,
        now
      );
    } catch (error) {
      this.logger.warn(
        `Could not read backlog stats for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  private async readCursorSafely(connectionId: string): Promise<Date | null> {
    // The cursor is a supplementary fact. Failing to read it must degrade this
    // one field rather than lose the backlog answer the operator came for.
    try {
      return await this.cursors.getMostRecentCursorUpdate(connectionId);
    } catch (error) {
      this.logger.warn(
        `Could not read cursor recency for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  private async readOrderSyncStartSafely(connectionId: string): Promise<Date | null> {
    // Supplementary like the cursor recency: a failed or malformed read yields
    // an honest absence rather than breaking the panel.
    try {
      const values = await this.cursors.getCursorValuesByKeySuffix(
        connectionId,
        ORDER_FEED_SEEDED_AT_SUFFIX
      );
      const instants = values
        .map((value) => new Date(value))
        .filter((date) => !Number.isNaN(date.getTime()))
        .sort((a, b) => a.getTime() - b.getTime());
      return instants[0] ?? null;
    } catch (error) {
      this.logger.warn(
        `Could not read order sync start for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  private async readOrderImportSafely(
    connectionId: string,
    now: Date
  ): Promise<OrderImportStatus | null> {
    // Supplementary like the cursor recency: a failed read is reported as unknown
    // (null), never as zero orders, so the panel can say it could not tell.
    try {
      return await this.jobRepository.getOrderImportStats(
        connectionId,
        new Date(now.getTime() - ORDER_IMPORT_RECENT_WINDOW_MS),
        new Date(now.getTime() - ORDER_IMPORT_HISTORY_WINDOW_MS)
      );
    } catch (error) {
      this.logger.warn(
        `Could not read order import figures for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  private async readOrdersPlacedFromSafely(connectionId: string): Promise<Date | null> {
    try {
      return parseOrdersPlacedFrom(
        await this.cursors.getCursor(connectionId, ORDERS_PLACED_FROM_CURSOR_KEY)
      );
    } catch (error) {
      this.logger.warn(
        `Could not read the orders placed-from floor for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }

  private async readOrderStartSafely(connectionId: string): Promise<OrderStartStatus | null> {
    // A choice still waiting for the next check wins over the one already applied:
    // it is what the operator last asked for, and the applied one is about to change.
    try {
      const [pendingRaw, appliedRaw] = await Promise.all([
        this.cursors.getCursor(connectionId, ORDER_SYNC_START_CURSOR_KEY),
        this.cursors.getCursor(connectionId, ORDER_SYNC_STARTED_CURSOR_KEY),
      ]);
      const pending = parseOrderSyncStart(pendingRaw);
      if (pending !== null) {
        return toOrderStartStatus(pending, null, true);
      }
      const applied = parseOrderSyncStarted(appliedRaw);
      return applied === null ? null : toOrderStartStatus(applied.start, applied.at, false);
    } catch (error) {
      this.logger.warn(
        `Could not read the order sync start for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }
}

function toOrderStartStatus(
  start: OrderSyncStart,
  appliedAt: Date | null,
  pending: boolean
): OrderStartStatus {
  return {
    mode: start.mode,
    from: start.mode === 'from' ? start.from : null,
    order: start.mode !== 'now' && start.order === 'newest-first' ? 'newest-first' : 'oldest-first',
    appliedAt,
    pending,
  };
}
