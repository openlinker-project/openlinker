/**
 * FiscalizationRegistrationReconcileHandler unit tests. Pins the age window
 * (default 2 h, clamped) handed to the core reconcile pass and the payload
 * validation.
 *
 * @module apps/worker/src/sync/handlers/__tests__
 */
import type { ConfigService } from '@nestjs/config';
import type { IFiscalInDoubtReconcileService } from '@openlinker/core/fiscalization';
import type { SyncJob } from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import {
  FISCAL_RECONCILE_MAX_AGE_MS_DEFAULT,
  FiscalizationRegistrationReconcileHandler,
  resolveFiscalReconcileMaxAgeMs,
} from '../fiscalization-registration-reconcile.handler';

function job(payload: unknown): SyncJob {
  return {
    id: 'job-1',
    jobType: 'fiscalization.registration.reconcile',
    connectionId: 'conn-1',
    payload,
  } as unknown as SyncJob;
}

describe('resolveFiscalReconcileMaxAgeMs', () => {
  it('should default to two hours when the env var is absent or unparseable', () => {
    expect(FISCAL_RECONCILE_MAX_AGE_MS_DEFAULT).toBe(7_200_000);
    expect(resolveFiscalReconcileMaxAgeMs(undefined)).toBe(7_200_000);
    expect(resolveFiscalReconcileMaxAgeMs('')).toBe(7_200_000);
    expect(resolveFiscalReconcileMaxAgeMs('abc')).toBe(7_200_000);
    expect(resolveFiscalReconcileMaxAgeMs('-5')).toBe(7_200_000);
  });

  it('should clamp a value outside the 15 min - 7 day range', () => {
    expect(resolveFiscalReconcileMaxAgeMs('1000')).toBe(15 * 60 * 1000);
    expect(resolveFiscalReconcileMaxAgeMs(String(30 * 24 * 60 * 60 * 1000))).toBe(
      7 * 24 * 60 * 60 * 1000
    );
    expect(resolveFiscalReconcileMaxAgeMs('3600000')).toBe(3_600_000);
  });
});

describe('FiscalizationRegistrationReconcileHandler', () => {
  let service: jest.Mocked<IFiscalInDoubtReconcileService>;
  let env: Record<string, string | undefined>;
  let handler: FiscalizationRegistrationReconcileHandler;

  beforeEach(() => {
    service = {
      reconcileConnection: jest.fn().mockResolvedValue({
        checked: 0,
        resolved: 0,
        notFound: 0,
        stillUnknown: 0,
        unsupported: false,
        checkFailed: 0,
      }),
    };
    env = {};
    const config = { get: (key: string) => env[key] } as unknown as ConfigService;
    handler = new FiscalizationRegistrationReconcileHandler(service, config);
  });

  it('should hand the connection, the clamped page size and the env age window to the service', async () => {
    env.OL_FISCAL_RECONCILE_MAX_AGE_MS = '3600000';

    const result = await handler.execute(job({ schemaVersion: 1, limit: 10_000 }));

    expect(result).toEqual({ outcome: 'ok' });
    expect(service.reconcileConnection).toHaveBeenCalledWith('conn-1', {
      limit: 200,
      maxAgeMs: 3_600_000,
    });
  });

  it('should use the default window and page size when neither is given', async () => {
    await handler.execute(job({ schemaVersion: 1 }));

    expect(service.reconcileConnection).toHaveBeenCalledWith('conn-1', {
      limit: 50,
      maxAgeMs: FISCAL_RECONCILE_MAX_AGE_MS_DEFAULT,
    });
  });

  it('should reject a payload without schemaVersion 1', async () => {
    await expect(handler.execute(job({ limit: 5 }))).rejects.toBeInstanceOf(SyncJobExecutionError);
    expect(service.reconcileConnection).not.toHaveBeenCalled();
  });

  it('should wrap a service failure so the job retries', async () => {
    service.reconcileConnection.mockRejectedValue(new Error('db down'));

    await expect(handler.execute(job({ schemaVersion: 1 }))).rejects.toBeInstanceOf(
      SyncJobExecutionError
    );
  });
});
