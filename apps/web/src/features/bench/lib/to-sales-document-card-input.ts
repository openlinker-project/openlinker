/**
 * Bench documents to sales document card input
 *
 * Wraps `describeBenchDocumentCard`, the bench's existing reading, and
 * translates each of its kinds into the neutral shape the shared resolver
 * decides from. Every kind maps to exactly one input, so no bench state changes
 * meaning.
 *
 * @module apps/web/src/features/bench/lib
 */
import type { CardRole } from '../../../shared/types/card-role.types';
import {
  type ReceiptLinkReading,
  type SalesDocumentCardInput,
  toRegulatoryStatus,
} from '../../sales-documents';
import type { BenchDocuments } from '../api/bench-parcel.types';
import { describeBenchDocumentCard, type BenchDocumentCard } from './bench-sales-document';

const BASE = {
  documentNumber: null,
  ksefNumber: null,
  regulatoryStatus: null,
  ksefTracked: false,
  printable: false,
  verificationUrl: null,
  receiptHandover: null,
  receiptLink: 'idle',
  blockReason: null,
  unresolvedReason: null,
  providerPlatformType: null,
  mailed: null,
  warehouseRelease: null,
} as const;

export interface BenchSalesDocumentCardInputArgs {
  readonly documents: BenchDocuments;
  readonly role: CardRole;
  readonly gift?: boolean;
  /** The state of the work-scoped receipt link read. */
  readonly receiptLink?: ReceiptLinkReading;
}

function fromCard(card: BenchDocumentCard): Omit<SalesDocumentCardInput, 'surface' | 'gift' | 'role'> {
  switch (card.kind) {
    case 'invoice-ready':
      return { ...BASE, kind: 'invoice', status: 'issued', documentNumber: card.documentNumber, printable: true };
    case 'invoice-not-printable':
      return { ...BASE, kind: 'invoice', status: 'issued', documentNumber: card.documentNumber };
    case 'invoice-link':
      return {
        ...BASE,
        kind: 'invoice',
        status: 'issued',
        documentNumber: card.documentNumber,
        verificationUrl: card.verificationUrl,
      };
    case 'invoice-in-progress':
      return { ...BASE, kind: 'invoice', status: 'issuing' };
    case 'invoice-rejected':
      return { ...BASE, kind: 'invoice', status: 'rejected' };
    case 'invoice-not-confirmed':
      return { ...BASE, kind: 'invoice', status: 'in-doubt' };
    case 'receipt-in-progress':
      return { ...BASE, kind: 'fiscal-receipt', status: 'issuing' };
    case 'receipt-made':
      return {
        ...BASE,
        kind: 'fiscal-receipt',
        status: 'issued',
        documentNumber: card.documentReference,
        receiptHandover: card.handover,
        providerPlatformType: card.platformType,
      };
    case 'receipt-rejected':
      return { ...BASE, kind: 'fiscal-receipt', status: 'rejected' };
    case 'receipt-not-confirmed':
      return { ...BASE, kind: 'fiscal-receipt', status: 'in-doubt' };
    case 'missing':
      return {
        ...BASE,
        kind: 'none',
        status: 'absent',
        blockReason: card.blockReason,
        unresolvedReason: card.unresolvedReason,
      };
    case 'unknown':
      return { ...BASE, kind: 'unknown', status: 'unrecognised' };
  }
}

export function toBenchSalesDocumentCardInput(
  args: BenchSalesDocumentCardInputArgs,
): SalesDocumentCardInput {
  const base = fromCard(describeBenchDocumentCard(args.documents));
  const doc = args.documents.document;
  // KSeF facts exist on the invoice arm only, and only once the API sends them (#4338).
  const regulatoryStatus =
    base.kind === 'invoice' && doc?.kind === 'invoice' ? toRegulatoryStatus(doc.regulatoryStatus) : null;
  const ksefTracked = regulatoryStatus !== null && regulatoryStatus !== 'not-applicable';
  return {
    ...base,
    surface: 'bench',
    regulatoryStatus,
    ksefTracked,
    ksefNumber: base.kind === 'invoice' && doc?.kind === 'invoice' ? (doc.clearanceReference ?? null) : null,
    // An invoice names its issuing platform too, so the card shows the same provider chip and route note.
    providerPlatformType: base.providerPlatformType ?? (base.kind === 'invoice' ? (doc?.platformType ?? null) : null),
    receiptLink: base.kind === 'fiscal-receipt' ? (args.receiptLink ?? 'idle') : 'idle',
    gift: args.gift ?? false,
    role: args.role,
  };
}
