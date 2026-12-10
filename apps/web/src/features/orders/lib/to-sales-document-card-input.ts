/**
 * Order documents to sales document card input
 *
 * Maps an order's invoice record or fiscal registration (and the persisted
 * block reasons) into the neutral shape the shared resolver decides from, so
 * the order page names the document in the same state the bench does.
 *
 * `printable` is the best the order page can say without the provider: an
 * issued invoice whose clearance, when KSeF tracks it, has been accepted. The
 * panel adapter for actions refines it with the provider's own capability.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { CardRole } from '../../../shared/types/card-role.types';
import type { FiscalRegistrationRecord } from '../../fiscalization';
import type { InvoiceRecord } from '../../invoicing';
import {
  isKsefPlatform,
  toRegulatoryStatus,
  type ReceiptLinkReading,
  type SalesDocumentCardInput,
  type SalesDocumentCardStatus,
} from '../../sales-documents';
import type { OrderRecord } from '../api/orders.types';

const EMPTY = {
  documentNumber: null,
  ksefNumber: null,
  regulatoryStatus: null,
  ksefTracked: false,
  printable: false,
  verificationUrl: null,
  receiptHandover: null,
  receiptLink: 'idle',
  providerPlatformType: null,
  mailed: null,
  warehouseRelease: null,
} as const;

function invoiceStatus(record: InvoiceRecord): SalesDocumentCardStatus {
  switch (record.status) {
    case 'pending':
    case 'issuing':
      return 'issuing';
    case 'issued':
      return 'issued';
    case 'failed':
      return record.failureMode === 'rejected' ? 'rejected' : 'in-doubt';
    default:
      return 'unrecognised';
  }
}

function receiptStatus(record: FiscalRegistrationRecord): SalesDocumentCardStatus {
  switch (record.status) {
    case 'pending':
    case 'registering':
      return 'issuing';
    case 'registered':
      return 'issued';
    case 'failed':
      return record.failureMode === 'rejected' ? 'rejected' : 'in-doubt';
    default:
      return 'unrecognised';
  }
}

/**
 * Which record the card is about. A document that went through beats one that
 * failed; otherwise the newest wins. Two live documents on one order breach the
 * one-document rule, and the older one is never hidden: the panel lists it.
 */
function pickRecord(
  invoice: InvoiceRecord | null,
  fiscal: readonly FiscalRegistrationRecord[],
): { invoice: InvoiceRecord } | { fiscal: FiscalRegistrationRecord } | null {
  const newestFiscal = [...fiscal].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  if (invoice === null) return newestFiscal === null ? null : { fiscal: newestFiscal };
  if (newestFiscal === null) return { invoice };
  const invoiceLive = invoice.status !== 'failed';
  const fiscalLive = newestFiscal.status !== 'failed';
  if (invoiceLive !== fiscalLive) return invoiceLive ? { invoice } : { fiscal: newestFiscal };
  return invoice.createdAt >= newestFiscal.createdAt ? { invoice } : { fiscal: newestFiscal };
}

export interface OrderSalesDocumentCardInputArgs {
  readonly order: Pick<OrderRecord, 'salesDocumentBlockReason' | 'salesDocumentUnresolvedReason'>;
  readonly invoice: InvoiceRecord | null;
  readonly fiscalRegistrations: readonly FiscalRegistrationRecord[];
  readonly role: CardRole;
  readonly receiptLink?: ReceiptLinkReading;
  /**
   * A receipt is being registered right now (queued, running or held by a peer):
   * the card says so even when no record exists yet, or when the newest record
   * is the refused attempt the next one will replace.
   */
  readonly receiptInFlight?: boolean;
  /** The kind routing decided on, for a document that is held, queued or on request: the card is still "the receipt" / "the invoice". */
  readonly routedKind?: string | null;
  /** #4461: a line with no catalogue product, see `SalesDocumentCardInput.unmatched`. */
  readonly unmatched?: 'awaiting' | 'checking' | 'accepted' | null;
}

export function toOrderSalesDocumentCardInput(
  args: OrderSalesDocumentCardInputArgs,
): SalesDocumentCardInput {
  const common = {
    surface: 'order',
    gift: false,
    role: args.role,
    unmatched: args.unmatched ?? null,
  } as const;
  const picked = pickRecord(args.invoice, args.fiscalRegistrations);

  if (args.receiptInFlight === true && args.invoice === null) {
    return {
      ...EMPTY,
      ...common,
      kind: 'fiscal-receipt',
      status: 'issuing',
      providerPlatformType: picked !== null && 'fiscal' in picked ? picked.fiscal.providerType : null,
      blockReason: null,
      unresolvedReason: null,
    };
  }

  if (picked === null) {
    const held = ['missing-tax-rate', 'trigger-model-batched', 'trigger-model-manual'].includes(
      args.order.salesDocumentBlockReason ?? '',
    );
    return {
      ...EMPTY,
      ...common,
      kind: held && (args.routedKind === 'invoice' || args.routedKind === 'fiscal-receipt') ? args.routedKind : 'none',
      status: 'absent',
      blockReason: args.order.salesDocumentBlockReason ?? null,
      unresolvedReason: args.order.salesDocumentUnresolvedReason ?? null,
    };
  }

  if ('invoice' in picked) {
    const record = picked.invoice;
    const regulatoryStatus = toRegulatoryStatus(record.regulatoryStatus);
    const ksefTracked =
      isKsefPlatform(record.providerType) ||
      (regulatoryStatus !== null && regulatoryStatus !== 'not-applicable');
    const status = invoiceStatus(record);
    return {
      ...EMPTY,
      ...common,
      kind: 'invoice',
      status,
      documentNumber: record.providerInvoiceNumber,
      ksefNumber: record.clearanceReference,
      regulatoryStatus,
      ksefTracked,
      // The server answers "can a person print this?" from the provider's own capabilities; a payload from an older
      // API carries no answer, and then the old status-based guess stands.
      printable:
        status === 'issued' &&
        (record.printable ?? (!ksefTracked || regulatoryStatus === 'accepted')),
      verificationUrl: record.verificationUrl ?? null,
      providerPlatformType: record.providerType,
      warehouseRelease: record.warehouseReleaseOutcome ?? null,
      blockReason: null,
      unresolvedReason: null,
    };
  }

  const record = picked.fiscal;
  return {
    ...EMPTY,
    ...common,
    kind: 'fiscal-receipt',
    status: receiptStatus(record),
    documentNumber: record.documentReference,
    providerPlatformType: record.providerType,
    receiptHandover: record.artefacts?.some((a) => a.medium === 'document')
      ? 'document'
      : record.artefacts?.some((a) => a.medium === 'link')
        ? 'link'
        : null,
    receiptLink: args.receiptLink ?? 'idle',
    blockReason: null,
    unresolvedReason: null,
  };
}
