import { describe, expect, it } from 'vitest';
import { resolveSalesDocumentCardState } from '../../sales-documents';
import type { BenchDocuments, BenchSalesDocument } from '../api/bench-parcel.types';
import { describeBenchDocumentCard, type BenchDocumentCardKind } from './bench-sales-document';
import { toBenchSalesDocumentCardInput } from './to-sales-document-card-input';

const LABEL = {
  state: 'ready',
  shipmentId: 's',
  carrier: 'inpost',
  trackingNumber: '1',
  providerCode: null,
  carrierMessage: null,
  carrierMessageRedacted: false,
  failedAt: null,
} as const;

const docs = (document: BenchSalesDocument | null | undefined, over: Partial<BenchDocuments> = {}): BenchDocuments => ({
  workId: 'w1',
  invoice: null,
  document,
  documentKind: null,
  blockReason: null,
  unresolvedReason: null,
  label: LABEL,
  ...over,
});

const inv = (over: Partial<BenchSalesDocument> = {}): BenchSalesDocument => ({
  kind: 'invoice',
  recordId: 'i',
  connectionId: 'c',
  platformType: null,
  status: 'issued',
  failureMode: null,
  documentNumber: 'FV/1',
  completedAt: null,
  printable: true,
  verificationUrl: null,
  artefacts: null,
  ...over,
});
const rec = (over: Partial<BenchSalesDocument> = {}): BenchSalesDocument =>
  inv({ kind: 'fiscal-receipt', status: 'registered', platformType: 'eparagony', printable: false, artefacts: [], ...over });

const stage = (d: BenchDocuments): string =>
  resolveSalesDocumentCardState(toBenchSalesDocumentCardInput({ documents: d, role: 'packer' })).stage;

/** One fixture per describeBenchDocumentCard kind, so a kind with no row fails. */
const FIXTURE: Record<BenchDocumentCardKind, [BenchDocuments, string]> = {
  'invoice-ready': [docs(inv()), 'issued'],
  'invoice-not-printable': [docs(inv({ printable: false })), 'notPrintable'],
  'invoice-link': [docs(inv({ printable: false, verificationUrl: 'https://x' })), 'link'],
  'invoice-in-progress': [docs(inv({ status: 'issuing' })), 'issuing'],
  'invoice-rejected': [docs(inv({ status: 'failed', failureMode: 'rejected' })), 'rejected'],
  'invoice-not-confirmed': [docs(inv({ status: 'failed', failureMode: null })), 'doubt'],
  'receipt-in-progress': [docs(rec({ status: 'registering' })), 'issuing'],
  'receipt-made': [docs(rec()), 'issued'],
  'receipt-rejected': [docs(rec({ status: 'failed', failureMode: 'rejected' })), 'rejected'],
  'receipt-not-confirmed': [docs(rec({ status: 'failed', failureMode: 'in-doubt' })), 'doubt'],
  missing: [docs(null), 'none'],
  unknown: [docs(inv({ status: 'brand-new' })), 'unknown'],
};

describe('toBenchSalesDocumentCardInput', () => {
  it.each(Object.entries(FIXTURE))('should map the bench kind %s to exactly one stage', (kind, [d, expected]) => {
    expect(describeBenchDocumentCard(d).kind).toBe(kind);
    expect(stage(d)).toBe(expected);
  });

  it('should carry the block reasons of a missing document into the batch and request stages', () => {
    expect(stage(docs(null, { blockReason: 'trigger-model-batched' }))).toBe('batch');
    expect(stage(docs(null, { blockReason: 'trigger-model-manual' }))).toBe('request');
    expect(stage(docs(null, { blockReason: 'missing-tax-rate' }))).toBe('blocked');
  });

  it('should read an API older than #3646 through its invoice slot', () => {
    const old = docs(undefined, {
      invoice: {
        state: 'ready',
        invoiceId: 'i',
        documentNumber: 'FV/9',
        issuedAt: null,
        verificationUrl: null,
        blockReason: null,
        unresolvedReason: null,
      },
    });
    expect(stage(old)).toBe('issued');
    expect(stage(docs(undefined))).toBe('unknown');
  });

  it('should hold a KSeF invoice at waiting until the clearance is accepted', () => {
    expect(stage(docs(inv({ printable: false, regulatoryStatus: 'submitted' })))).toBe('waiting');
    expect(stage(docs(inv({ regulatoryStatus: 'accepted', clearanceReference: 'K-1' })))).toBe('issued');
    expect(stage(docs(inv({ regulatoryStatus: 'rejected', printable: false })))).toBe('ksefRejected');
  });

  it('should carry the receipt link reading only for a receipt', () => {
    const input = toBenchSalesDocumentCardInput({
      documents: docs(rec({ artefacts: [{ medium: 'link', disposition: 'send', label: null, contentType: null }] })),
      role: 'packer',
      receiptLink: 'ready',
    });
    expect(resolveSalesDocumentCardState(input).handover).toBe('link');
  });
});
