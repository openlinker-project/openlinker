/**
 * ConnectionDiagnosticsResponseDto - unit tests (#3179)
 *
 * `fromDomain`'s merge rule: a document registration is real connection
 * activity even when its `sync_jobs` row has left this read's own recent-job
 * window, so `lastSucceededAt` / `lastFailedAt` take the most recent
 * observation ACROSS sync jobs, fiscal registrations and invoices - never
 * sync jobs alone.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import { SyncJobEntity as SyncJob } from '@openlinker/core/sync';
import { FiscalRegistrationRecord } from '@openlinker/core/fiscalization';
import { InvoiceRecord } from '@openlinker/core/invoicing';
import { ConnectionDiagnosticsResponseDto } from './connection-diagnostics-response.dto';

const CONNECTION = new Connection(
  'connection-123',
  'eparagony',
  'Fiscal receipts',
  'active',
  {},
  'cred_123',
  new Date('2025-01-01'),
  new Date('2025-01-01'),
  undefined,
  ['Fiscalization'],
);

function fiscalRecord(
  status: 'registered' | 'failed',
  overrides: { registeredAt?: Date | null; updatedAt?: Date; failureReason?: string | null } = {},
): FiscalRegistrationRecord {
  const at = overrides.updatedAt ?? new Date('2025-01-01T10:00:00Z');
  return new FiscalRegistrationRecord(
    'fiscal-1',
    'connection-123',
    'ol_order_1',
    'eparagony',
    'fiscal:connection-123:ol_order_1',
    status,
    null,
    status === 'registered' ? '210' : null,
    null,
    overrides.registeredAt ?? null,
    null,
    null,
    status === 'failed' ? 'rejected' : null,
    overrides.failureReason ?? null,
    null,
    null,
    at,
    at,
  );
}

function invoiceRecord(
  status: 'issued' | 'failed',
  overrides: { issuedAt?: Date | null; updatedAt?: Date; failureReason?: string | null } = {},
): InvoiceRecord {
  const at = overrides.updatedAt ?? new Date('2025-01-01T10:00:00Z');
  return new InvoiceRecord(
    'invoice-1',
    'connection-123',
    'ol_order_1',
    'ksef',
    'invoice',
    status,
    null,
    null,
    'not-applicable',
    null,
    'invoice-key-1',
    null,
    overrides.issuedAt ?? null,
    null,
    at,
    at,
    status === 'failed' ? 'rejected' : null,
    null,
    overrides.failureReason ?? null,
    null,
  );
}

function syncJob(status: 'succeeded' | 'queued' | 'dead', updatedAt: Date, lastError: string | null = null): SyncJob {
  return new SyncJob(
    'job-1',
    'marketplace.orders.poll',
    'connection-123',
    {},
    status,
    'key-1',
    1,
    10,
    updatedAt,
    null,
    null,
    lastError,
    updatedAt,
    updatedAt,
  );
}

describe('ConnectionDiagnosticsResponseDto.fromDomain', () => {
  it('reports "Never" when no sync jobs, fiscal registrations or invoices exist', () => {
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [], [], []);

    expect(dto.lastSucceededAt).toBeNull();
    expect(dto.lastFailedAt).toBeNull();
    expect(dto.recentErrors).toEqual([]);
    expect(dto.unreadableSources).toEqual([]);
  });

  it('defaults unreadableSources to empty when the caller omits it', () => {
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, []);

    expect(dto.unreadableSources).toEqual([]);
  });

  it('carries unreadableSources through verbatim, distinguishing "unknown" from a confirmed zero', () => {
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [], [], [], [
      'fiscalRegistrations',
    ]);

    // Nothing observed from the two readable sources, so the timestamps are
    // still null - but unreadableSources says that null is NOT a confirmed
    // "Never", only "fiscalRegistrations could not be checked".
    expect(dto.lastSucceededAt).toBeNull();
    expect(dto.unreadableSources).toEqual(['fiscalRegistrations']);
  });

  it('reports a fiscal registration as the last success with no sync jobs at all', () => {
    const registered = fiscalRecord('registered', {
      registeredAt: new Date('2025-01-05T09:00:00Z'),
      updatedAt: new Date('2025-01-05T09:00:01Z'),
    });

    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [], [registered], []);

    expect(dto.lastSucceededAt).toBe('2025-01-05T09:00:00.000Z');
    expect(dto.lastFailedAt).toBeNull();
  });

  it('falls back to updatedAt when a registered record has no registeredAt', () => {
    const registered = fiscalRecord('registered', {
      registeredAt: null,
      updatedAt: new Date('2025-01-05T09:00:01Z'),
    });

    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [], [registered], []);

    expect(dto.lastSucceededAt).toBe('2025-01-05T09:00:01.000Z');
  });

  it('picks the most recent success across sync jobs, fiscal registrations and invoices', () => {
    const job = syncJob('succeeded', new Date('2025-01-01T10:00:00Z'));
    const registered = fiscalRecord('registered', { registeredAt: new Date('2025-01-03T00:00:00Z') });
    const issued = invoiceRecord('issued', { issuedAt: new Date('2025-01-06T00:00:00Z') });

    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [job], [registered], [issued]);

    expect(dto.lastSucceededAt).toBe('2025-01-06T00:00:00.000Z');
  });

  it('orders recentErrors newest-first ACROSS sources, not by source', () => {
    // Deliberately fed in the order the three sources are read, with the
    // OLDEST first: the panel renders this array verbatim, so a concatenated
    // order would sit a month-old job error above today's invoice failure.
    const job = syncJob('dead', new Date('2025-01-01T10:00:00Z'), 'transport timeout');
    const failedFiscal = fiscalRecord('failed', {
      updatedAt: new Date('2025-02-10T10:00:00Z'),
      failureReason: 'authority rejected receipt',
    });
    const failedInvoice = invoiceRecord('failed', {
      updatedAt: new Date('2025-02-11T10:00:00Z'),
      failureReason: 'buyer VAT id rejected',
    });

    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [job], [failedFiscal], [failedInvoice]);

    expect(dto.recentErrors).toEqual([
      'buyer VAT id rejected',
      'authority rejected receipt',
      'transport timeout',
    ]);
    expect(dto.lastFailedAt).toBe('2025-02-11T10:00:00.000Z');
  });

  it('keeps source order for two failures sharing one instant (stable sort)', () => {
    const at = new Date('2025-03-01T08:00:00Z');
    const job = syncJob('dead', at, 'transport timeout');
    const failedFiscal = fiscalRecord('failed', { updatedAt: at, failureReason: 'authority rejected receipt' });

    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [job], [failedFiscal], []);

    expect(dto.recentErrors).toEqual(['transport timeout', 'authority rejected receipt']);
  });

  it('counts a registered record as success but ignores an in-flight "registering" one', () => {
    const registered = fiscalRecord('registered', { registeredAt: null, updatedAt: new Date() });
    const inFlight = new FiscalRegistrationRecord(
      'fiscal-2',
      'connection-123',
      'ol_order_2',
      'eparagony',
      'fiscal:connection-123:ol_order_2',
      'registering',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      new Date(),
      new Date(),
      new Date(),
    );

    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION,
      [],
      [registered, inFlight],
      [],
    );

    expect(dto.lastSucceededAt).not.toBeNull();
    expect(dto.lastFailedAt).toBeNull();
  });
});

describe('ConnectionDiagnosticsResponseDto.fromDomain - failures a later run fixed (#4530)', () => {
  const AUTH = 'HTTP 401: Provided access token is invalid';
  const failedAt = new Date('2026-12-07T21:58:00Z');
  const fixedAt = new Date('2026-12-09T12:19:00Z');

  function job(
    id: string,
    jobType: SyncJob['jobType'],
    status: 'succeeded' | 'queued' | 'dead',
    updatedAt: Date,
    lastError: string | null = null,
  ): SyncJob {
    return new SyncJob(id, jobType, 'connection-123', {}, status, `key-${id}`, 1, 10, updatedAt, null, null, lastError, updatedAt, updatedAt);
  }

  it('should report no open failure when a newer run of the same job type succeeded', () => {
    const dead = job('a', 'marketplace.orders.poll', 'dead', failedAt, AUTH);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [dead], [], [], [], new Map([['marketplace.orders.poll', fixedAt]]),
    );

    expect(dto.lastFailedAt).toBeNull();
    expect(dto.recentErrors).toEqual([]);
    expect(dto.lastSupersededFailureAt).toBe(failedAt.toISOString());
    expect(dto.recentJobs[0]?.supersededAt).toBe(fixedAt.toISOString());
  });

  it('should keep a failure open when only a different job type succeeded later', () => {
    const dead = job('a', 'master.product.syncAll', 'dead', failedAt, AUTH);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [dead], [], [], [], new Map([['marketplace.orders.poll', fixedAt]]),
    );

    expect(dto.lastFailedAt).toBe(failedAt.toISOString());
    expect(dto.recentErrors).toEqual([AUTH]);
    expect(dto.lastSupersededFailureAt).toBeNull();
    expect(dto.recentJobs[0]?.supersededAt).toBeNull();
  });

  it('should keep a per-entity failure open when another entity of the same job type succeeded later', () => {
    // A success creating offer B says nothing about the offer A that was never created.
    const dead = job('a', 'marketplace.offer.create', 'dead', failedAt, AUTH);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [dead], [], [], [], new Map([['marketplace.offer.create', fixedAt]]),
    );

    expect(dto.lastFailedAt).toBe(failedAt.toISOString());
    expect(dto.recentErrors).toEqual([AUTH]);
    expect(dto.lastSupersededFailureAt).toBeNull();
    expect(dto.recentJobs[0]?.supersededAt).toBeNull();
  });

  it('should treat a per-entity job that recovered on its own retry as fixed', () => {
    const recovered = job('a', 'marketplace.order.sync', 'succeeded', fixedAt, AUTH);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [recovered], [], [], [], new Map());

    expect(dto.lastFailedAt).toBeNull();
    expect(dto.recentJobs[0]?.supersededAt).toBe(fixedAt.toISOString());
  });

  it('should keep a failure open when the last success of its type is older than the failure', () => {
    const dead = job('a', 'master.product.syncAll', 'dead', fixedAt, AUTH);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [dead], [], [], [], new Map([['master.product.syncAll', failedAt]]),
    );

    expect(dto.lastFailedAt).toBe(fixedAt.toISOString());
    expect(dto.recentJobs[0]?.supersededAt).toBeNull();
  });

  it('should treat a succeeded job that recorded an error as fixed by itself', () => {
    const recovered = job('a', 'marketplace.orders.poll', 'succeeded', fixedAt, AUTH);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [recovered], [], [], [], new Map());

    expect(dto.lastFailedAt).toBeNull();
    expect(dto.recentJobs[0]?.supersededAt).toBe(fixedAt.toISOString());
  });

  it('should leave invoice failures open whatever the job successes say', () => {
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [], [], [invoiceRecord('failed', { updatedAt: failedAt, failureReason: 'rejected' })], [],
      new Map([['invoicing.issue' as SyncJob['jobType'], fixedAt]]),
    );

    expect(dto.lastFailedAt).toBe(failedAt.toISOString());
    expect(dto.recentErrors).toEqual(['rejected']);
  });

  function refusedPoll(updatedAt: Date): SyncJob {
    return new SyncJob('r', 'marketplace.orders.poll', 'connection-123', {}, 'succeeded', 'key-r', 1, 10, updatedAt, null, null, null, updatedAt, updatedAt, 'business_failure');
  }

  it('should report a recurring job that ended as a business failure as the last failure', () => {
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [refusedPoll(failedAt)], [], [], [], new Map(),
    );

    expect(dto.lastFailedAt).toBe(failedAt.toISOString());
    expect(dto.lastSucceededAt).toBeNull();
    expect(dto.recentJobs[0]?.outcome).toBe('business_failure');
    expect(dto.recentJobs[0]?.supersededAt).toBeNull();
  });

  it('should treat a business failure as fixed once a newer run of the same job type succeeded', () => {
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(
      CONNECTION, [refusedPoll(failedAt)], [], [], [], new Map([['marketplace.orders.poll', fixedAt]]),
    );

    expect(dto.lastFailedAt).toBeNull();
    expect(dto.lastSupersededFailureAt).toBe(failedAt.toISOString());
    expect(dto.recentJobs[0]?.supersededAt).toBe(fixedAt.toISOString());
  });

  it('should not report a per-entity business failure as a connection failure', () => {
    const rejectedOffer = new SyncJob('o', 'marketplace.offer.create', 'connection-123', {}, 'succeeded', 'key-o', 1, 10, failedAt, null, null, null, failedAt, failedAt, 'business_failure');
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [rejectedOffer], [], [], [], new Map());

    expect(dto.lastFailedAt).toBeNull();
  });

  it('should leave a job without an error unmarked', () => {
    const ok = job('a', 'marketplace.orders.poll', 'succeeded', fixedAt);
    const dto = ConnectionDiagnosticsResponseDto.fromDomain(CONNECTION, [ok], [], [], [], new Map([['marketplace.orders.poll', fixedAt]]));

    expect(dto.recentJobs[0]?.supersededAt).toBeNull();
  });
});
