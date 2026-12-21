/**
 * Unit tests for the fiscal-safety derive functions (#1240).
 *
 * These pure functions are the single source of truth for the retry gate and
 * display status mapping. The fiscal-safe DEFAULT — that an absent / unknown
 * `failureMode` collapses to `in-doubt` (never Retry) — is the highest-value
 * invariant in the invoicing redesign and is pinned explicitly here.
 */
import { describe, it, expect } from 'vitest';

import {
  canRetryInvoice,
  deriveInvoiceDisplayStatus,
  resolveFailureCopy,
  isConnectionSettingFailureCode,
} from './derive-invoice-display';
import type { InvoiceRecord } from '../api/invoicing.types';

function makeRecord(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: 'inv-1',
    orderId: 'order-1',
    connectionId: 'conn-1',
    providerType: 'subiekt-gt',
    documentType: 'invoice',
    status: 'pending',
    providerInvoiceId: null,
    providerInvoiceNumber: null,
    regulatoryStatus: 'not-applicable',
    clearanceReference: null,
    pdfUrl: null,
    failureMode: null,
    failureCode: null,
    failureReason: null,
    issuedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    orderSummary: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// deriveInvoiceDisplayStatus
// ---------------------------------------------------------------------------

describe('deriveInvoiceDisplayStatus', () => {
  it('returns not-issued for null (no invoice record)', () => {
    expect(deriveInvoiceDisplayStatus(null)).toBe('not-issued');
  });

  it('returns pending for a pending row', () => {
    expect(deriveInvoiceDisplayStatus(makeRecord({ status: 'pending' }))).toBe('pending');
  });

  it('returns issuing for an issuing row', () => {
    expect(deriveInvoiceDisplayStatus(makeRecord({ status: 'issuing' }))).toBe('issuing');
  });

  it('returns issued for an issued row', () => {
    expect(deriveInvoiceDisplayStatus(makeRecord({ status: 'issued' }))).toBe('issued');
  });

  it('returns failed for failed + rejected (nothing was issued — safe to retry)', () => {
    expect(
      deriveInvoiceDisplayStatus(makeRecord({ status: 'failed', failureMode: 'rejected' })),
    ).toBe('failed');
  });

  it('returns in-doubt for failed + in-doubt (a document may exist)', () => {
    expect(
      deriveInvoiceDisplayStatus(makeRecord({ status: 'failed', failureMode: 'in-doubt' })),
    ).toBe('in-doubt');
  });

  // FISCAL-SAFE DEFAULT: absent / unknown failureMode ⇒ in-doubt, never failed
  it('returns in-doubt for failed + failureMode:null (fiscal-safe default)', () => {
    expect(
      deriveInvoiceDisplayStatus(makeRecord({ status: 'failed', failureMode: null })),
    ).toBe('in-doubt');
  });
});

// ---------------------------------------------------------------------------
// canRetryInvoice
// ---------------------------------------------------------------------------

describe('canRetryInvoice', () => {
  it('returns false for null (no invoice)', () => {
    expect(canRetryInvoice(null)).toBe(false);
  });

  it('returns false for pending', () => {
    expect(canRetryInvoice(makeRecord({ status: 'pending' }))).toBe(false);
  });

  it('returns false for issuing (live lease — in-flight)', () => {
    expect(canRetryInvoice(makeRecord({ status: 'issuing' }))).toBe(false);
  });

  it('returns false for issued (terminal success)', () => {
    expect(canRetryInvoice(makeRecord({ status: 'issued' }))).toBe(false);
  });

  it('returns true for failed + rejected (nothing was issued)', () => {
    expect(
      canRetryInvoice(makeRecord({ status: 'failed', failureMode: 'rejected' })),
    ).toBe(true);
  });

  it('returns false for failed + in-doubt (document may exist — no blind retry)', () => {
    expect(
      canRetryInvoice(makeRecord({ status: 'failed', failureMode: 'in-doubt' })),
    ).toBe(false);
  });

  // FISCAL-SAFE DEFAULT: absent failureMode must NEVER enable Retry
  it('returns false for failed + failureMode:null (fiscal-safe default — no blind retry)', () => {
    expect(
      canRetryInvoice(makeRecord({ status: 'failed', failureMode: null })),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// resolveFailureCopy
// ---------------------------------------------------------------------------

describe('resolveFailureCopy', () => {
  it('returns known failure code copy', () => {
    const copy = resolveFailureCopy(
      makeRecord({ status: 'failed', failureCode: 'buyer-tax-id-invalid' }),
    );
    expect(copy).toMatch(/tax ID/i);
  });

  it('returns in-doubt-safe generic copy for null failureCode', () => {
    const copy = resolveFailureCopy(makeRecord({ status: 'failed', failureCode: null }));
    expect(copy).toMatch(/confirm whether/i);
  });
});

describe('resolveFailureCopy - provider rejection naming fields (#4624)', () => {
  it('should add the refused field names the adapter stored', () => {
    const copy = resolveFailureCopy(
      makeRecord({
        status: 'failed',
        failureMode: 'rejected',
        failureCode: 'provider-rejected',
        failureReason: 'inFakt refused these fields: services.tax_symbol.',
      }),
    );
    expect(copy).toContain('services.tax_symbol');
  });

  it('should keep the fixed copy alone when the stored reason is the generic one', () => {
    const copy = resolveFailureCopy(
      makeRecord({
        status: 'failed',
        failureMode: 'rejected',
        failureCode: 'provider-rejected',
        failureReason: 'The invoicing provider rejected the request.',
      }),
    );
    expect(copy).not.toContain('The invoicing provider rejected the request.');
  });
});

describe('resolveFailureCopy - connection missing a setting (#3772)', () => {
  it('should show the stored reason, which names the missing setting', () => {
    const reason = 'This connection has no seller tax number set, which every invoice requires.';
    expect(
      resolveFailureCopy(
        makeRecord({
          status: 'failed',
          failureMode: 'rejected',
          failureCode: 'connection-setup-incomplete',
          failureReason: reason,
        }),
      ),
    ).toBe(reason);
  });

  it('should fall back to fixed copy pointing at the connection when no reason was stored', () => {
    expect(
      resolveFailureCopy(
        makeRecord({
          status: 'failed',
          failureMode: 'rejected',
          failureCode: 'connection-setup-incomplete',
          failureReason: null,
        }),
      ),
    ).toContain('Complete the connection’s settings');
  });

  it('should never show the stored reason for any other code', () => {
    expect(
      resolveFailureCopy(
        makeRecord({
          status: 'failed',
          failureMode: 'rejected',
          failureCode: 'provider-rejected',
          failureReason: 'The invoicing provider rejected the request.',
        }),
      ),
    ).toContain('Check the order’s data');
  });
});

describe('resolveFailureCopy - provider refused a connection setting', () => {  const reason =
    'The seller tax number on this connection is not the one registered with your eparagony account. Correct it in the connection settings, then retry (code 41).';

  it('should show the stored reason naming the refused setting', () => {
    expect(
      resolveFailureCopy(
        makeRecord({
          status: 'failed',
          failureMode: 'rejected',
          failureCode: 'connection-setting-rejected',
          failureReason: reason,
        }),
      ),
    ).toBe(reason);
  });

  it('should fall back to copy pointing at the connection, not the order, when no reason was stored', () => {
    const copy = resolveFailureCopy(
      makeRecord({
        status: 'failed',
        failureMode: 'rejected',
        failureCode: 'connection-setting-rejected',
        failureReason: null,
      }),
    );
    expect(copy).toContain('connection’s settings');
    expect(copy).not.toContain('order’s data');
  });

  it('should treat both connection codes, and only those, as fixed on the connection', () => {
    expect(isConnectionSettingFailureCode('connection-setup-incomplete')).toBe(true);
    expect(isConnectionSettingFailureCode('connection-setting-rejected')).toBe(true);
    expect(isConnectionSettingFailureCode('provider-rejected')).toBe(false);
    expect(isConnectionSettingFailureCode(null)).toBe(false);
  });
});

describe('resolveFailureCopy - provider answered without settling', () => {
  it('should not describe an answered in-doubt failure as a timeout', () => {
    const copy = resolveFailureCopy(
      makeRecord({
        status: 'failed',
        failureMode: 'in-doubt',
        failureCode: 'provider-answer-inconclusive',
      }),
    );
    expect(copy).toContain('answered');
    expect(copy).not.toMatch(/timed out/);
    expect(copy).toContain('Check the provider before re-issuing');
  });
});

