import { describe, expect, it } from 'vitest';
import type { FiscalRegistrationRecord } from '../../fiscalization';
import type { InvoiceRecord } from '../../invoicing';
import { resolveSalesDocumentCardState } from '../../sales-documents';
import { toOrderSalesDocumentCardInput } from './to-sales-document-card-input';

const invoice = (over: Partial<InvoiceRecord> = {}): InvoiceRecord =>
  ({
    id: 'i1',
    providerType: 'infakt',
    status: 'issued',
    providerInvoiceNumber: 'FV/1',
    regulatoryStatus: 'not-applicable',
    clearanceReference: null,
    failureMode: null,
    createdAt: '2026-11-27T10:00:00Z',
    ...over,
  }) as unknown as InvoiceRecord;

const receipt = (over: Partial<FiscalRegistrationRecord> = {}): FiscalRegistrationRecord =>
  ({
    id: 'r1',
    providerType: 'eparagony',
    status: 'registered',
    documentReference: 'PAR/1',
    failureMode: null,
    artefacts: [],
    createdAt: '2026-11-27T10:00:00Z',
    ...over,
  }) as unknown as FiscalRegistrationRecord;

const run = (
  inv: InvoiceRecord | null,
  fis: FiscalRegistrationRecord[],
  order = {},
  receiptInFlight = false,
): ReturnType<typeof resolveSalesDocumentCardState> =>
  resolveSalesDocumentCardState(
    toOrderSalesDocumentCardInput({
      order,
      invoice: inv,
      fiscalRegistrations: fis,
      role: 'operator',
      receiptInFlight,
    }),
  );

describe('toOrderSalesDocumentCardInput', () => {
  it.each([
    ['pending', 'issuing'],
    ['issuing', 'issuing'],
    ['issued', 'issued'],
  ] as const)('should map the invoice status %s to the %s stage', (status, stage) => {
    expect(run(invoice({ status, regulatoryStatus: 'accepted' }), []).stage).toBe(stage);
  });

  it('should split a failed invoice by its failure mode, with a missing mode meaning in doubt', () => {
    expect(run(invoice({ status: 'failed', failureMode: 'rejected' }), []).stage).toBe('rejected');
    expect(run(invoice({ status: 'failed', failureMode: 'in-doubt' }), []).stage).toBe('doubt');
    expect(run(invoice({ status: 'failed', failureMode: null }), []).stage).toBe('doubt');
  });

  it('should map an invoice status this build does not know to unknown', () => {
    expect(run(invoice({ status: 'weird' as InvoiceRecord['status'] }), []).stage).toBe('unknown');
  });

  it('should read a KSeF invoice by its clearance and carry the KSeF number', () => {
    const waiting = run(invoice({ providerType: 'ksef', regulatoryStatus: 'submitted' }), []);
    expect(waiting.stage).toBe('waiting');
    const accepted = run(
      invoice({ providerType: 'ksef', regulatoryStatus: 'accepted', clearanceReference: 'K-1' }),
      [],
    );
    expect(accepted.stage).toBe('issued');
    expect(accepted.facts.ksefNumber).toBe('value');
  });

  it('should map a receipt through its own status axis', () => {
    expect(run(null, [receipt({ status: 'registered' })]).stage).toBe('issued');
    expect(run(null, [receipt({ status: 'registering' })]).stage).toBe('issuing');
    expect(run(null, [receipt({ status: 'failed', failureMode: 'rejected' })]).stage).toBe('rejected');
  });

  it('should read an order with no record by its persisted block reason', () => {
    expect(run(null, [], { salesDocumentBlockReason: 'trigger-model-batched' }).stage).toBe('batch');
    expect(run(null, []).stage).toBe('none');
  });

  it('should prefer a document that went through over one that failed', () => {
    const failed = invoice({ status: 'failed', failureMode: 'rejected', createdAt: '2026-11-28T10:00:00Z' });
    expect(run(failed, [receipt()]).stage).toBe('issued');
    expect(run(failed, [receipt()]).noun).toBe('receipt');
  });

  it('should use the newest of two live documents', () => {
    const newer = receipt({ createdAt: '2026-11-29T10:00:00Z' });
    expect(run(invoice(), [newer]).noun).toBe('receipt');
  });

  it('should read a receipt being registered as issuing, with or without a record', () => {
    const queued = toOrderSalesDocumentCardInput({
      order: { salesDocumentBlockReason: null, salesDocumentUnresolvedReason: null },
      invoice: null,
      fiscalRegistrations: [],
      role: 'admin',
      receiptInFlight: true,
    });
    expect(queued.kind).toBe('fiscal-receipt');
    expect(queued.status).toBe('issuing');
    // The newest record is the refused attempt the next one replaces.
    expect(
      run(null, [receipt({ status: 'failed', failureMode: 'rejected' })], {}, true).stage,
    ).toBe('issuing');
  });

  describe('what the server says about printing', () => {
    it('should read an issued invoice the server calls printable as issued', () => {
      expect(run(invoice({ printable: true, verificationUrl: null }), []).stage).toBe('issued');
    });

    it('should read a link-only invoice as link, and one with neither as not printable', () => {
      expect(run(invoice({ printable: false, verificationUrl: 'https://authority.example/v/1' }), []).stage).toBe('link');
      expect(run(invoice({ printable: false, verificationUrl: null }), []).stage).toBe('notPrintable');
    });

    it('should fall back to the status-based reading when an older API sends no answer', () => {
      // inFakt relays to KSeF, so the old guess waits for the clearance to be accepted.
      expect(run(invoice({ regulatoryStatus: 'accepted' }), []).stage).toBe('issued');
      expect(run(invoice({ regulatoryStatus: 'submitted' }), []).stage).not.toBe('issued');
    });
  });
});
