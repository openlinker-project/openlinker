/**
 * Fakturownia Invoicing Adapter
 *
 * Issues invoices and corrections in one Fakturownia account and reads their
 * KSeF state. Fakturownia sends to KSeF itself (`gov_save_and_send`), so this
 * is a `RegulatoryStatusReader`, not a transmitter: OpenLinker builds no FA(3)
 * and holds no KSeF session.
 *
 * One document per idempotency key: the key travels, hashed, as `oid` with
 * `oid_unique: "yes"`, so Fakturownia refuses a second document with a 422. That
 * 422, and any answer that leaves the outcome unknown, is settled by reading the
 * document back by `oid`.
 *
 * A request without a key gets a one-off `oid`: core never deduplicates such a
 * request (R1 on `IInvoiceService`), so it must not find an earlier document of
 * the order, but its own lost answer can still be looked up.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/adapters
 */
import { createHash, randomUUID } from 'crypto';
import {
  InvoiceRecord,
  RegulatoryDocumentNotReadyError,
  UnsupportedRegulatoryDocumentKindError,
  type BankAccountsReader,
  type CorrectionIssuer,
  type DocumentType,
  type GetInvoiceQuery,
  type InvoicingBankAccount,
  type InvoicingPort,
  type IssueCorrectionCommand,
  type IssueInvoiceCommand,
  type IssueInvoiceResult,
  type PendingDocumentResolution,
  type PendingDocumentResolver,
  type RegulatoryClearanceResult,
  type RegulatoryDocument,
  type RegulatoryDocumentKind,
  type RegulatoryDocumentReader,
  type RegulatoryLocateCriteria,
  type RegulatoryLocateResult,
  type RegulatoryRecordLocator,
  type RegulatoryStatusReader,
  type UpsertCustomerCommand,
  type UpsertCustomerResult,
} from '@openlinker/core/invoicing';
import type { LoggerPort } from '@openlinker/shared/logging';
import { FakturowniaApiError } from '../../domain/exceptions/fakturownia-api.error';
import { FakturowniaRefusedError } from '../../domain/exceptions/fakturownia-refused.error';
import type {
  FakturowniaBankAccount,
  FakturowniaGovFields,
  FakturowniaInvoice,
  FakturowniaInvoiceRequest,
} from '../../domain/types/fakturownia-api.types';
import type { FakturowniaConnectionConfig } from '../../domain/types/fakturownia-connection.types';
import { fakturowniaRejectedFields } from '../http/fakturownia-http-client';
import type { IFakturowniaHttpClient } from '../http/fakturownia-http-client.interface';
import {
  MAX_CORRECTION_REASON_LENGTH,
  resolveCurrency,
  toBuyerFields,
  toClearance,
  toCorrectionPositions,
  toDocumentLines,
  toPositions,
  toSeller,
  toTaxBasisFields,
} from './fakturownia-invoice.mapper';

export const FAKTUROWNIA_PROVIDER_TYPE = 'fakturownia';

const DOCUMENT_TIME_ZONE = 'Europe/Warsaw';

/**
 * `oid` for an idempotency key. Fakturownia allows 40 characters (live check
 * 2026-12-29) and core's automatic key is longer, so the key is hashed: 128
 * bits, the same for the same key.
 */
export function toOid(idempotencyKey: string): string {
  return `ol-${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}`;
}

/** A calendar day in Poland, where the seller's legal dates are counted. */
function toWarsawDate(date: Date): string {
  // `sv-SE` formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('sv-SE', { timeZone: DOCUMENT_TIME_ZONE }).format(date);
}

export class FakturowniaInvoicingAdapter
  implements
    InvoicingPort,
    CorrectionIssuer,
    RegulatoryStatusReader,
    RegulatoryDocumentReader,
    RegulatoryRecordLocator,
    PendingDocumentResolver,
    BankAccountsReader
{
  constructor(
    private readonly connectionId: string,
    private readonly http: IFakturowniaHttpClient,
    private readonly logger: LoggerPort,
    private readonly config: FakturowniaConnectionConfig = {}
  ) {}

  getSupportedDocumentTypes(): DocumentType[] {
    return ['invoice', 'corrected'];
  }

  /**
   * No request: the buyer travels on every document. Fakturownia keeps its own
   * client cards, and referring to one would print the card instead of the buyer.
   */
  upsertCustomer(cmd: UpsertCustomerCommand): Promise<UpsertCustomerResult> {
    const taxId = cmd.buyer.taxId?.value.trim();
    return Promise.resolve({
      providerCustomerId: `${FAKTUROWNIA_PROVIDER_TYPE}:${taxId || `${this.connectionId}:guest`}`,
    });
  }

  async issueInvoice(cmd: IssueInvoiceCommand): Promise<IssueInvoiceResult> {
    const documentType = cmd.documentType ?? 'invoice';
    if (documentType !== 'invoice') {
      throw new FakturowniaRefusedError(
        'OpenLinker issues only VAT invoices and corrections in Fakturownia.'
      );
    }
    const issueDate = toWarsawDate(cmd.issuedAt ?? new Date());
    const positions = toPositions(cmd.lines);
    const buyer = toBuyerFields(cmd.buyer);
    const invoice = await this.create({
      kind: 'vat',
      ...this.idempotencyFields(cmd.idempotencyKey ?? randomUUID()),
      issue_date: issueDate,
      sell_date: cmd.saleInstant ? toWarsawDate(cmd.saleInstant) : (cmd.saleDate ?? issueDate),
      currency: resolveCurrency(cmd.currency),
      ...this.paymentFields(cmd.paymentMethod),
      ...buyer,
      ...toTaxBasisFields(positions, buyer.buyer_country, cmd.annotations, this.config),
      positions,
    });
    return {
      ...this.toResult(invoice, cmd.orderId, documentType, cmd.idempotencyKey),
      documentLines: toDocumentLines(invoice.positions),
    };
  }

  async issueCorrection(cmd: IssueCorrectionCommand): Promise<IssueInvoiceResult> {
    const original = cmd.originalDocument;
    if (!original) {
      // Fakturownia does not copy the buyer onto a correction, so without the
      // original there is nobody to correct the document for.
      throw new FakturowniaRefusedError(
        'OpenLinker has no copy of the original document, so it cannot be corrected from here. Correct it in Fakturownia.'
      );
    }
    const reason = cmd.reason?.trim() ?? '';
    if ([...reason].length > MAX_CORRECTION_REASON_LENGTH) {
      throw new FakturowniaRefusedError(
        `The correction reason is longer than ${MAX_CORRECTION_REASON_LENGTH} characters, the KSeF limit. Shorten it and issue again.`
      );
    }
    const positions = toCorrectionPositions(original.lines, cmd.lines);
    const buyer = toBuyerFields(original.buyer);
    const invoice = await this.create({
      kind: 'correction',
      invoice_id: cmd.originalProviderInvoiceId,
      from_invoice_id: cmd.originalProviderInvoiceId,
      ...(reason ? { correction_reason: reason } : {}),
      ...this.idempotencyFields(cmd.idempotencyKey),
      issue_date: toWarsawDate(cmd.issuedAt ?? new Date()),
      ...(original.saleDate ? { sell_date: original.saleDate } : {}),
      currency: resolveCurrency(original.currency),
      ...this.paymentFields(undefined),
      ...buyer,
      ...toTaxBasisFields(positions, buyer.buyer_country, original.annotations, this.config),
      positions,
    });
    // No `documentLines`: a correction's own positions are differences, while
    // core records the document's lines as they stand after it.
    return this.toResult(invoice, cmd.orderId, cmd.documentType ?? 'corrected', cmd.idempotencyKey);
  }

  async getInvoice(query: GetInvoiceQuery): Promise<InvoiceRecord | null> {
    if (!('providerInvoiceId' in query)) return null;
    try {
      const invoice = await this.http.get<FakturowniaInvoice>(
        this.invoicePath(query.providerInvoiceId)
      );
      const type = invoice.kind === 'correction' ? 'corrected' : 'invoice';
      return this.toResult(invoice, '', type, undefined).record;
    } catch (error) {
      if (error instanceof FakturowniaApiError && error.statusCode === 404) return null;
      throw error;
    }
  }

  async getClearanceStatus(record: InvoiceRecord): Promise<RegulatoryClearanceResult> {
    if (!record.providerInvoiceId) return { regulatoryStatus: 'not-applicable' };
    return toClearance(
      await this.http.get<FakturowniaGovFields>(this.invoicePath(record.providerInvoiceId), {
        'fields[invoice]': 'gov_status,gov_id,gov_error_messages',
      })
    );
  }

  supportedRegulatoryDocumentKinds(): readonly RegulatoryDocumentKind[] {
    return ['confirmation', 'rendered'];
  }

  async getRegulatoryDocument(
    record: InvoiceRecord,
    kind: RegulatoryDocumentKind = 'confirmation'
  ): Promise<RegulatoryDocument> {
    if (kind === 'source') throw new UnsupportedRegulatoryDocumentKindError(kind);
    if (!record.providerInvoiceId) throw new RegulatoryDocumentNotReadyError(kind);
    const id = encodeURIComponent(record.providerInvoiceId);
    const file =
      kind === 'rendered'
        ? await this.http.getBinary(`/invoices/${id}.pdf`)
        : await this.http.getBinary(`/invoices/${id}/attachment`, {
            kind: 'gov_upo',
          });
    if (file === null) throw new RegulatoryDocumentNotReadyError(kind);
    return { content: file.data, contentType: file.contentType };
  }

  /** Crash recovery: a document whose answer never reached the record is found by its key. */
  async locateByQuery(criteria: RegulatoryLocateCriteria): Promise<RegulatoryLocateResult | null> {
    if (!criteria.idempotencyKey) return null;
    const invoice = await this.findByOid(toOid(criteria.idempotencyKey));
    if (!invoice) return null;
    const clearance = toClearance(invoice);
    return {
      providerInvoiceId: String(invoice.id),
      regulatoryStatus: clearance.regulatoryStatus,
      clearanceReference: clearance.clearanceReference ?? null,
    };
  }

  /**
   * `providerTaskRef` is the `oid` of a correction whose create got no answer.
   * "Not found" is a safe refusal: a repeat uses the same `oid`, which
   * Fakturownia accepts only once.
   */
  async resolvePendingDocument(providerTaskRef: string): Promise<PendingDocumentResolution> {
    const invoice = await this.findByOid(providerTaskRef);
    if (!invoice) {
      return { state: 'refused', reason: 'Fakturownia did not create the document.' };
    }
    const { record, seller, documentDates } = this.toResult(invoice, '', 'corrected', undefined);
    return {
      state: 'created',
      providerInvoiceId: String(invoice.id),
      providerInvoiceNumber: record.providerInvoiceNumber,
      regulatoryStatus: record.regulatoryStatus,
      clearanceReference: record.clearanceReference,
      issuedAt: record.issuedAt,
      seller,
      documentDates,
    };
  }

  async listBankAccounts(): Promise<InvoicingBankAccount[]> {
    const accounts = await this.http.get<FakturowniaBankAccount[]>('/bank_accounts.json');
    return accounts
      .filter((account) => account.bank_account_number)
      .map((account) => ({
        id: String(account.id),
        accountNumber: account.bank_account_number ?? '',
        // The picker and the config validator both need a non-empty name.
        bankName: account.bank_name?.trim() || 'Bank',
        isDefault: (account.bank_account_version_departments ?? []).some(
          (department) => department.main_on_department === true
        ),
      }));
  }

  // --- internals ------------------------------------------------------------

  private invoicePath(providerInvoiceId: string): string {
    return `/invoices/${encodeURIComponent(providerInvoiceId)}.json`;
  }

  private idempotencyFields(
    key: string | undefined
  ): Pick<FakturowniaInvoiceRequest, 'oid' | 'oid_unique'> {
    return key ? { oid: toOid(key), oid_unique: 'yes' } : {};
  }

  /**
   * The order's own method when the source named one, else the connection
   * default. The account goes on transfers explicitly: without it Fakturownia
   * prints every account the company shows on invoices.
   */
  private paymentFields(
    method: IssueInvoiceCommand['paymentMethod']
  ): Pick<FakturowniaInvoiceRequest, 'payment_type' | 'bank_accounts'> {
    const type =
      method === 'cash_on_delivery'
        ? 'cash_on_delivery'
        : method === 'bank_transfer'
          ? 'transfer'
          : (this.config.defaultPaymentMethod ?? 'transfer');
    const account = type === 'transfer' ? this.config.bankAccount : null;
    return {
      payment_type: type,
      ...(account ? { bank_accounts: [{ bank_account_number: account.accountNumber }] } : {}),
    };
  }

  private async create(request: FakturowniaInvoiceRequest): Promise<FakturowniaInvoice> {
    try {
      const invoice = await this.http.post<FakturowniaInvoice>('/invoices.json', {
        gov_save_and_send: true,
        invoice: request,
      });
      this.logger.log(`Fakturownia ${request.kind} created: ${invoice.id}`);
      return invoice;
    } catch (error) {
      if (!(error instanceof FakturowniaApiError) || !request.oid) throw error;
      const isDuplicate =
        error.statusCode === 422 && fakturowniaRejectedFields(error.responseBody).includes('oid');
      if (!isDuplicate && error.failureMode !== 'in-doubt') throw error;
      return this.settleByOid(request.oid, request.kind, error);
    }
  }

  /** The create's outcome is unknown, or the key is taken: read the document it left behind. */
  private async settleByOid(
    oid: string,
    kind: FakturowniaInvoiceRequest['kind'],
    cause: FakturowniaApiError
  ): Promise<FakturowniaInvoice> {
    let found: FakturowniaInvoice | null = null;
    try {
      found = await this.findByOid(oid);
    } catch {
      this.logger.warn('Fakturownia lookup by oid failed; the document stays in doubt');
    }
    if (found && found.kind === kind) {
      this.logger.log(`Fakturownia ${kind} ${found.id} already exists for this request; using it`);
      return found;
    }
    throw new FakturowniaApiError(cause.message, cause.statusCode, {
      failureMode: 'in-doubt',
      providerTaskRef: oid,
      cause,
    });
  }

  private async findByOid(oid: string): Promise<FakturowniaInvoice | null> {
    const matches = await this.http.get<FakturowniaInvoice[]>('/invoices.json', {
      oid,
      // The list can be filtered by date; a document of any age has to be found.
      period: 'all',
      include_positions: 'true',
    });
    // Compared again here: a filter the API ignored would return other documents.
    return matches.find((invoice) => invoice.oid === oid) ?? null;
  }

  private toResult(
    invoice: FakturowniaInvoice,
    orderId: string,
    documentType: string,
    idempotencyKey: string | undefined
  ): IssueInvoiceResult {
    const now = new Date();
    const clearance = toClearance(invoice);
    return {
      record: new InvoiceRecord(
        randomUUID(),
        this.connectionId,
        orderId,
        FAKTUROWNIA_PROVIDER_TYPE,
        documentType,
        'issued',
        String(invoice.id),
        invoice.number ?? null,
        clearance.regulatoryStatus,
        clearance.clearanceReference ?? null,
        idempotencyKey ?? null,
        // The PDF is served through `getRegulatoryDocument('rendered')`; the
        // public `view_url` would hand a buyer's document to anyone with the link.
        null,
        invoice.created_at ? new Date(invoice.created_at) : now,
        null,
        now,
        now
      ),
      seller: toSeller(invoice),
      ...(invoice.issue_date
        ? { documentDates: { issueDate: invoice.issue_date, saleDate: invoice.sell_date ?? null } }
        : {}),
    };
  }
}
