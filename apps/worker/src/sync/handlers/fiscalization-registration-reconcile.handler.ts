/**
 * Fiscalization Registration Reconcile Handler
 *
 * Thin delegate for `fiscalization.registration.reconcile`: the automatic re-check
 * of a connection's in-doubt fiscal registrations (a receipt the provider had not
 * confirmed when the registration's poll budget ran out). Delegates to the core
 * `FiscalInDoubtReconcileService`, which re-runs the operator's own reconcile -
 * never a resend (ADR-042 decision 7). The scheduler fans this out, one job per
 * `Fiscalization` connection, every 15 minutes.
 *
 * Bounded by age: only records younger than `OL_FISCAL_RECONCILE_MAX_AGE_MS`
 * (default 2 h) are asked about, so a sale the provider never confirms stops
 * being polled and waits for an operator instead.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  SyncJobHandler,
  SyncJobHandlerResult,
  SyncJob,
  FiscalizationRegistrationReconcilePayloadV1,
} from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import {
  FISCAL_IN_DOUBT_RECONCILE_SERVICE_TOKEN,
  type IFiscalInDoubtReconcileService,
} from '@openlinker/core/fiscalization';
import { Logger } from '@openlinker/shared/logging';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export const FISCAL_RECONCILE_MAX_AGE_MS_DEFAULT = 2 * 60 * 60 * 1000;
const FISCAL_RECONCILE_MAX_AGE_MS_MIN = 15 * 60 * 1000;
const FISCAL_RECONCILE_MAX_AGE_MS_MAX = 7 * 24 * 60 * 60 * 1000;

/**
 * Resolve the age window from the raw env value: absent or unparseable means
 * the default, anything else is clamped so a typo can neither switch the pass
 * off (a tiny window) nor make it poll a week-old backlog every tick.
 */
export function resolveFiscalReconcileMaxAgeMs(raw: string | undefined): number {
  const parsed = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return FISCAL_RECONCILE_MAX_AGE_MS_DEFAULT;
  }
  return Math.min(
    Math.max(parsed, FISCAL_RECONCILE_MAX_AGE_MS_MIN),
    FISCAL_RECONCILE_MAX_AGE_MS_MAX
  );
}

@Injectable()
export class FiscalizationRegistrationReconcileHandler implements SyncJobHandler {
  private readonly logger = new Logger(FiscalizationRegistrationReconcileHandler.name);

  constructor(
    @Inject(FISCAL_IN_DOUBT_RECONCILE_SERVICE_TOKEN)
    private readonly reconcileService: IFiscalInDoubtReconcileService,
    private readonly configService: ConfigService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const limit = this.getLimit(job);
    const maxAgeMs = resolveFiscalReconcileMaxAgeMs(
      this.configService.get<string>('OL_FISCAL_RECONCILE_MAX_AGE_MS')
    );

    try {
      const result = await this.reconcileService.reconcileConnection(job.connectionId, {
        limit,
        maxAgeMs,
      });
      this.logger.log(
        `fiscalization.registration.reconcile completed (connection=${job.connectionId}): checked=${result.checked}, resolved=${result.resolved}, notFound=${result.notFound}, stillUnknown=${result.stillUnknown}, checkFailed=${result.checkFailed}, unsupported=${result.unsupported}`
      );
      return { outcome: 'ok' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SyncJobExecutionError(
        `In-doubt fiscal reconcile failed: ${message}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }

  private getLimit(job: SyncJob): number {
    const payload = job.payload as Partial<FiscalizationRegistrationReconcilePayloadV1> | undefined;
    if (payload === null || typeof payload !== 'object' || payload.schemaVersion !== 1) {
      throw new SyncJobExecutionError(
        'Invalid fiscalization.registration.reconcile payload: expected an object with schemaVersion=1',
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    return Math.min(
      typeof payload.limit === 'number' && payload.limit > 0 ? payload.limit : DEFAULT_LIMIT,
      MAX_LIMIT
    );
  }
}
