/**
 * Fiscal In-Doubt Reconcile Service Unit Tests
 *
 * Pins the two properties the automatic pass rests on: it only ever asks about
 * IN-DOUBT records inside the age window, and it only ever reconciles (never
 * registers again).
 */
import { FiscalInDoubtReconcileService } from './fiscal-in-doubt-reconcile.service';
import type { IFiscalRegistrationService } from './fiscal-registration.service.interface';
import type { FiscalRegistrationRecordRepositoryPort } from '../../domain/ports/fiscal-registration-record-repository.port';
import type { FiscalRegistrationRecord } from '../../domain/entities/fiscal-registration-record.entity';
import { FiscalRegistrationNotInDoubtException } from '../../domain/exceptions/fiscal-registration-not-in-doubt.exception';

function rec(id: string, inDoubt = true): FiscalRegistrationRecord {
  return { id, isInDoubt: inDoubt } as unknown as FiscalRegistrationRecord;
}

describe('FiscalInDoubtReconcileService', () => {
  const NOW = new Date('2026-12-10T12:00:00.000Z');
  const TWO_HOURS = 2 * 60 * 60 * 1000;
  let repo: jest.Mocked<Pick<FiscalRegistrationRecordRepositoryPort, 'findManyKeyset'>>;
  let registrations: jest.Mocked<Pick<IFiscalRegistrationService, 'reconcileInDoubt' | 'register'>>;
  let service: FiscalInDoubtReconcileService;

  beforeEach(() => {
    repo = { findManyKeyset: jest.fn().mockResolvedValue({ items: [], nextCursor: null }) };
    registrations = {
      reconcileInDoubt: jest.fn(),
      register: jest.fn(),
    };
    service = new FiscalInDoubtReconcileService(
      repo as unknown as FiscalRegistrationRecordRepositoryPort,
      registrations as unknown as IFiscalRegistrationService
    );
  });

  it('should read only failed records of the connection created inside the age window', async () => {
    await service.reconcileConnection('conn-1', { limit: 50, maxAgeMs: TWO_HOURS, now: NOW });

    expect(repo.findManyKeyset).toHaveBeenCalledWith(
      {
        status: 'failed',
        connectionId: 'conn-1',
        createdFrom: new Date('2026-12-10T10:00:00.000Z'),
      },
      { limit: 50, cursor: undefined }
    );
  });

  it('should reconcile only in-doubt records and skip terminal rejections', async () => {
    repo.findManyKeyset.mockResolvedValue({
      items: [rec('a'), rec('rejected', false), rec('b')],
      nextCursor: null,
    });
    registrations.reconcileInDoubt
      .mockResolvedValueOnce({ outcome: 'resolved', record: rec('a') })
      .mockResolvedValueOnce({ outcome: 'still-unknown', record: rec('b') });

    const result = await service.reconcileConnection('conn-1', {
      limit: 50,
      maxAgeMs: TWO_HOURS,
      now: NOW,
    });

    expect(registrations.reconcileInDoubt.mock.calls).toEqual([['a'], ['b']]);
    expect(registrations.register).not.toHaveBeenCalled();
    expect(result).toEqual({
      checked: 2,
      resolved: 1,
      notFound: 0,
      stillUnknown: 1,
      unsupported: false,
      checkFailed: 0,
    });
  });

  it('should walk every page of the window via the keyset cursor', async () => {
    const cursor = { createdAt: new Date('2026-12-10T11:00:00.000Z'), id: 'a' };
    repo.findManyKeyset
      .mockResolvedValueOnce({ items: [rec('a')], nextCursor: cursor })
      .mockResolvedValueOnce({ items: [rec('b')], nextCursor: null });
    registrations.reconcileInDoubt.mockResolvedValue({ outcome: 'not-found', record: rec('x') });

    const result = await service.reconcileConnection('conn-1', {
      limit: 1,
      maxAgeMs: TWO_HOURS,
      now: NOW,
    });

    expect(repo.findManyKeyset).toHaveBeenLastCalledWith(expect.anything(), { limit: 1, cursor });
    expect(result.notFound).toBe(2);
  });

  it('should stop asking once the adapter reports it cannot locate registrations', async () => {
    repo.findManyKeyset.mockResolvedValue({ items: [rec('a'), rec('b')], nextCursor: null });
    registrations.reconcileInDoubt.mockResolvedValue({ outcome: 'unsupported', record: rec('a') });

    const result = await service.reconcileConnection('conn-1', {
      limit: 50,
      maxAgeMs: TWO_HOURS,
      now: NOW,
    });

    expect(registrations.reconcileInDoubt).toHaveBeenCalledTimes(1);
    expect(result.unsupported).toBe(true);
  });

  it('should count a failed check and carry on with the next record', async () => {
    repo.findManyKeyset.mockResolvedValue({
      items: [rec('a'), rec('b'), rec('c')],
      nextCursor: null,
    });
    registrations.reconcileInDoubt
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockRejectedValueOnce(new FiscalRegistrationNotInDoubtException('b', 'registered'))
      .mockResolvedValueOnce({ outcome: 'resolved', record: rec('c') });

    const result = await service.reconcileConnection('conn-1', {
      limit: 50,
      maxAgeMs: TWO_HOURS,
      now: NOW,
    });

    expect(result.checkFailed).toBe(1);
    expect(result.resolved).toBe(1);
  });
});
