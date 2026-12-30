/**
 * wFirma Invoicing Adapter
 *
 * Issues invoices and corrections in one wFirma company and reads their KSeF
 * state. wFirma sends to KSeF itself when the company has it switched on, so
 * this is a `RegulatoryStatusReader`, not a transmitter.
 *
 * One document per idempotency key: the key travels, hashed, as `id_external`.
 * wFirma is not known to refuse a repeated `id_external`, and a search by it may
 * miss a document created a moment ago. So the adapter looks the document up
 * before creating it, looks again when the answer is lost, and treats "not
 * found" as "not known", never as "not created".
 *
 * A request without a key gets a one-off `id_external`: core never deduplicates
 * such a request (R1 on `IInvoiceService`), but its own lost answer can still be
 * looked up.
 *
 * @module libs/integrations/wfirma/src/infrastructure/adapters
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
  type InvoiceLine,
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
import { WfirmaApiError } from '../../domain/exceptions/wfirma-api.error';
import { WfirmaRefusedError } from '../../domain/exceptions/wfirma-refused.error';
import {
  wfirmaParentId,
  wfirmaRecords,
  wfirmaText,
  type WfirmaCompanyAccount,
  type WfirmaInvoice,
  type WfirmaInvoiceContent,
  type WfirmaInvoiceRequest,
} from '../../domain/types/wfirma-api.types';
import type { WfirmaConnectionConfig } from '../../domain/types/wfirma-connection.types';
import type { IWfirmaHttpClient } from '../http/wfirma-http-client.interface';
import {
  MAX_CORRECTION_REASON_LENGTH,
  resolveCurrency,
  toChangedLines,
  toClearance,
  toContractor,
  toDocumentLines,
  toLines,
  totalDiffers,
} from './wfirma-invoice.mapper';

export const WFIRMA_PROVIDER_TYPE = 'wfirma';

const DOCUMENT_TIME_ZONE = 'Europe/Warsaw';
const MAX_CORRECTION_CHAIN = 20;

/** `id_external` for an idempotency key: 128 bits, the same for the same key. */
export function toExternalId(idempotencyKey: string): string {
  return `ol-${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}`;
}

/** A calendar day in Poland, where the seller's legal dates are counted. */
function toWarsawDate(date: Date): string {
  // `sv-SE` formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('sv-SE', { timeZone: DOCUMENT_TIME_ZONE }).format(date);
}

/** wFirma's list shape: `{"0": {name: item}, "1": ...}`. */
function numbered(name: string, items: readonly unknown[]): Record<string, unknown> {
  return Object.fromEntries(items.map((item, index) => [String(index), { [name]: item }]));
}

export class WfirmaInvoicingAdapter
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
    private readonly http: IWfirmaHttpClient,
    private readonly logger: LoggerPort,
    private readonly config: WfirmaConnectionConfig = {}
  ) {}

  getSupportedDocumentTypes(): DocumentType[] {
    return ['invoice', 'corrected'];
  }

  /** No request: the buyer travels on every document. */
  upsertCustomer(cmd: UpsertCustomerCommand): Promise<UpsertCustomerResult> {
    const taxId = cmd.buyer.taxId?.value.trim();
    return Promise.resolve({
      providerCustomerId: `${WFIRMA_PROVIDER_TYPE}:${taxId || `${this.connectionId}:guest`}`,
    });
  }

  async issueInvoice(cmd: IssueInvoiceCommand): Promise<IssueInvoiceResult> {
    const documentType = cmd.documentType ?? 'invoice';
    if (documentType !== 'invoice') {
      throw new WfirmaRefusedError('OpenLinker issues only VAT invoices and corrections in wFirma.');
    }
    const issueDate = toWarsawDate(cmd.issuedAt ?? new Date());
    const request: WfirmaInvoiceRequest = {
      type: 'normal',
      price_type: 'brutto',
      id_external: toExternalId(cmd.idempotencyKey ?? randomUUID()),
      date: issueDate,
      disposaldate: cmd.saleInstant ? toWarsawDate(cmd.saleInstant) : (cmd.saleDate ?? issueDate),
      paymentdate: issueDate,
      currency: resolveCurrency(cmd.currency),
      ...this.paymentFields(cmd.paymentMethod),
      contractor: toContractor(cmd.buyer),
      lines: toLines(cmd.lines),
    };
    const existing = cmd.idempotencyKey ? await this.findBeforeCreate(request) : null;
    const invoice = existing ?? (await this.create(request));
    if (totalDiffers(invoice, cmd.lines)) {
      this.logger.warn(`wFirma total of document ${wfirmaText(invoice.id)} differs from the order lines`);
    }
    return {
      ...this.toResult(invoice, cmd.orderId, documentType, cmd.idempotencyKey),
      documentLines: toDocumentLines(invoice),
    };
  }

  async issueCorrection(cmd: IssueCorrectionCommand): Promise<IssueInvoiceResult> {
    const original = cmd.originalDocument;
    if (!original) {
      throw new WfirmaRefusedError(
        'OpenLinker has no copy of the original document, so it cannot be corrected from here. Correct it in wFirma.'
      );
    }
    const reason = cmd.reason?.trim() ?? '';
    if ([...reason].length > MAX_CORRECTION_REASON_LENGTH) {
      throw new WfirmaRefusedError(
        `The correction reason is longer than ${MAX_CORRECTION_REASON_LENGTH} characters, the KSeF limit. Shorten it and issue again.`
      );
    }
    const changed = toChangedLines(original.lines, cmd.lines);
    const issueDate = toWarsawDate(cmd.issuedAt ?? new Date());
    const draft: Omit<WfirmaInvoiceRequest, 'lines'> = {
      type: 'correction',
      parent_id: cmd.originalProviderInvoiceId,
      price_type: 'brutto',
      id_external: toExternalId(cmd.idempotencyKey ?? randomUUID()),
      ...(reason ? { description: reason } : {}),
      date: issueDate,
      ...(original.saleDate ? { disposaldate: original.saleDate } : {}),
      paymentdate: issueDate,
      currency: resolveCurrency(original.currency),
      ...this.paymentFields(undefined),
      contractor: toContractor(cmd.buyerOverride ?? original.buyer),
    };

    const existing = cmd.idempotencyKey ? await this.findBeforeCreate(draft) : null;
    let invoice = existing;
    if (!invoice) {
      const lineIds = await this.beforeCreate(() =>
        this.currentLineIds(cmd.originalProviderInvoiceId, original.lines)
      );
      invoice = await this.create({
        ...draft,
        lines: changed.map(({ index, request }) => ({ parent_id: lineIds[index], ...request })),
      });
    }
    // No `documentLines`: whether a correction's own lines hold the difference
    // or the state after it is not documented.
    return this.toResult(invoice, cmd.orderId, cmd.documentType ?? 'corrected', cmd.idempotencyKey);
  }

  async getInvoice(query: GetInvoiceQuery): Promise<InvoiceRecord | null> {
    if (!('providerInvoiceId' in query)) return null;
    try {
      const invoice = await this.read(query.providerInvoiceId);
      const type = invoice.type === 'correction' ? 'corrected' : 'invoice';
      return this.toResult(invoice, '', type, undefined, this.documentDay(invoice)).record;
    } catch (error) {
      if (error instanceof WfirmaApiError && error.code === 'NOT FOUND') return null;
      throw error;
    }
  }

  async getClearanceStatus(record: InvoiceRecord): Promise<RegulatoryClearanceResult> {
    if (!record.providerInvoiceId) return { regulatoryStatus: 'not-applicable' };
    const invoice = await this.read(record.providerInvoiceId);
    const clearance = toClearance(invoice, record.issuedAt ?? record.createdAt);
    const code = wfirmaText(invoice.ksef_status);
    if (code && clearance.regulatoryStatus === 'submitted') {
      // Only 200 is documented; the others are learned from this line.
      this.logger.log(`wFirma document ${record.providerInvoiceId}: ksef_status ${code}`);
    }
    return clearance;
  }

  /** wFirma's API gives no UPO. */
  supportedRegulatoryDocumentKinds(): readonly RegulatoryDocumentKind[] {
    return ['rendered'];
  }

  async getRegulatoryDocument(
    record: InvoiceRecord,
    kind: RegulatoryDocumentKind = 'confirmation'
  ): Promise<RegulatoryDocument> {
    if (kind !== 'rendered') throw new UnsupportedRegulatoryDocumentKindError(kind);
    if (!record.providerInvoiceId) throw new RegulatoryDocumentNotReadyError(kind);
    // Before the KSeF number arrives wFirma serves a "transaction confirmation"
    // under the same action, which is not the invoice.
    const { regulatoryStatus } = await this.getClearanceStatus(record);
    if (regulatoryStatus === 'submitted') throw new RegulatoryDocumentNotReadyError(kind);
    const content = await this.http.download(
      `invoices/download/${encodeURIComponent(record.providerInvoiceId)}`,
      { invoices: { parameters: numbered('parameter', [{ name: 'page', value: 'invoice' }]) } }
    );
    return { content, contentType: 'application/pdf' };
  }

  /** Crash recovery. `null` leaves the record in doubt; core does not send it again. */
  async locateByQuery(criteria: RegulatoryLocateCriteria): Promise<RegulatoryLocateResult | null> {
    if (!criteria.idempotencyKey) return null;
    const invoice = await this.findByExternalId(toExternalId(criteria.idempotencyKey));
    if (!invoice) return null;
    const clearance = toClearance(invoice, this.documentDay(invoice));
    return {
      providerInvoiceId: wfirmaText(invoice.id),
      regulatoryStatus: clearance.regulatoryStatus,
      clearanceReference: clearance.clearanceReference ?? null,
    };
  }

  /**
   * `providerTaskRef` is the `id_external` of a document whose create got no
   * answer. Never `refused`: "not found" proves nothing here, and `refused`
   * would let the operator issue a second document.
   */
  async resolvePendingDocument(providerTaskRef: string): Promise<PendingDocumentResolution> {
    const invoice = await this.findByExternalId(providerTaskRef);
    if (!invoice) return { state: 'processing' };
    const day = this.documentDay(invoice);
    const { record, documentDates } = this.toResult(invoice, '', 'corrected', undefined, day);
    return {
      state: 'created',
      providerInvoiceId: wfirmaText(invoice.id),
      providerInvoiceNumber: record.providerInvoiceNumber,
      regulatoryStatus: record.regulatoryStatus,
      clearanceReference: record.clearanceReference,
      issuedAt: record.issuedAt,
      documentDates,
    };
  }

  async listBankAccounts(): Promise<InvoicingBankAccount[]> {
    const answer = await this.http.call('company_accounts/find');
    return wfirmaRecords<WfirmaCompanyAccount>(answer.company_accounts, 'company_account')
      .filter((account) => wfirmaText(account.id) && account.number?.trim())
      .map((account) => ({
        id: wfirmaText(account.id),
        accountNumber: account.number?.trim() ?? '',
        // The picker and the config validator both need a non-empty name.
        bankName: account.bank_name?.trim() || account.name?.trim() || 'Bank',
        // wFirma's API does not say which account is the default one.
        isDefault: false,
      }));
  }

  // --- internals ------------------------------------------------------------

  /** The order's own method when the source named one, else the connection default. */
  private paymentFields(
    method: IssueInvoiceCommand['paymentMethod']
  ): Pick<WfirmaInvoiceRequest, 'paymentmethod' | 'company_account'> {
    const paymentmethod =
      method === 'cash_on_delivery'
        ? 'cod'
        : method === 'bank_transfer'
          ? 'transfer'
          : (this.config.defaultPaymentMethod ?? 'transfer');
    const account = paymentmethod === 'transfer' ? this.config.bankAccount : null;
    return { paymentmethod, ...(account ? { company_account: { id: account.id } } : {}) };
  }

  private async create(request: WfirmaInvoiceRequest): Promise<WfirmaInvoice> {
    const { lines, ...document } = request;
    try {
      const answer = await this.http.call('invoices/add', {
        invoices: numbered('invoice', [
          { ...document, invoicecontents: numbered('invoicecontent', lines) },
        ]),
      });
      const invoice = wfirmaRecords<WfirmaInvoice>(answer.invoices, 'invoice')[0];
      if (!wfirmaText(invoice?.id)) {
        throw new WfirmaApiError('wFirma invoices/add answered without a document', null, {
          httpStatus: 200,
        });
      }
      this.logger.log(`wFirma ${request.type} created: ${wfirmaText(invoice.id)}`);
      return invoice;
    } catch (error) {
      if (!(error instanceof WfirmaApiError) || error.failureMode !== 'in-doubt') throw error;
      return this.settle(request, error);
    }
  }

  /** The create's outcome is unknown: use the document it left behind, or stay in doubt. */
  private async settle(
    request: WfirmaInvoiceRequest,
    cause: WfirmaApiError
  ): Promise<WfirmaInvoice> {
    let found: WfirmaInvoice | null = null;
    try {
      found = await this.findByExternalId(request.id_external, request.type);
    } catch {
      this.logger.warn('wFirma lookup by id_external failed; the document stays in doubt');
    }
    if (found) return found;
    throw new WfirmaApiError(cause.message, cause.code, {
      httpStatus: cause.httpStatus,
      failureMode: 'in-doubt',
      providerTaskRef: request.id_external,
      cause,
    });
  }

  private async findBeforeCreate(
    request: Pick<WfirmaInvoiceRequest, 'id_external' | 'type'>
  ): Promise<WfirmaInvoice | null> {
    const found = await this.beforeCreate(() =>
      this.findByExternalId(request.id_external, request.type)
    );
    if (found) {
      this.logger.log(`wFirma document ${wfirmaText(found.id)} already exists for this request; using it`);
    }
    return found;
  }

  /** A read that fails before the create leaves nothing in doubt: nothing was sent. */
  private async beforeCreate<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof WfirmaApiError) || error.failureMode !== 'in-doubt') throw error;
      throw new WfirmaApiError(error.message, error.code, {
        httpStatus: error.httpStatus,
        failureMode: 'rejected',
        reason: 'wFirma did not answer, so the document was not sent. Try again.',
        cause: error,
      });
    }
  }

  private async findByExternalId(
    externalId: string,
    type?: WfirmaInvoiceRequest['type']
  ): Promise<WfirmaInvoice | null> {
    const answer = await this.http.call('invoices/find', {
      invoices: {
        parameters: {
          limit: 20,
          conditions: {
            and: numbered('condition', [
              { field: 'id_external', operator: 'eq', value: externalId },
            ]),
          },
        },
      },
    });
    // Compared again here: a filter the API ignored would return other documents.
    return (
      wfirmaRecords<WfirmaInvoice>(answer.invoices, 'invoice').find(
        (invoice) =>
          wfirmaText(invoice.id) !== '' &&
          wfirmaText(invoice.id_external) === externalId &&
          (type === undefined || invoice.type === type)
      ) ?? null
    );
  }

  private async read(providerInvoiceId: string): Promise<WfirmaInvoice> {
    const path = `invoices/get/${encodeURIComponent(providerInvoiceId)}`;
    const answer = await this.http.call(path);
    const invoice = wfirmaRecords<WfirmaInvoice>(answer.invoices, 'invoice')[0];
    if (wfirmaText(invoice?.id) !== providerInvoiceId) {
      throw new WfirmaApiError(`wFirma ${path} answered without the document`, null, {
        httpStatus: 200,
      });
    }
    return invoice;
  }

  /**
   * The wFirma line id that currently stands for each of our lines. A further
   * correction must point at the lines of the LAST correction, and that one may
   * hold only the lines it changed, so the chain is replayed from the invoice up.
   */
  private async currentLineIds(
    documentId: string,
    lines: readonly InvoiceLine[]
  ): Promise<string[]> {
    const chain: WfirmaInvoice[] = [];
    let nextId = documentId;
    while (nextId && chain.length < MAX_CORRECTION_CHAIN) {
      const document = await this.read(nextId);
      chain.unshift(document);
      nextId = document.type === 'correction' ? wfirmaParentId(document) : '';
    }
    const [invoice, ...corrections] = chain;
    const contents = (document: WfirmaInvoice): WfirmaInvoiceContent[] =>
      wfirmaRecords<WfirmaInvoiceContent>(document.invoicecontents, 'invoicecontent');

    const base = contents(invoice);
    const matches =
      invoice.type !== 'correction' &&
      base.length === lines.length &&
      base.every((line, i) => wfirmaText(line.id) && line.name?.trim() === lines[i].name.trim());
    // A correction made in wFirma itself is one OpenLinker's copy does not know.
    const known = Number(wfirmaText(invoice.corrections) || 0) <= corrections.length;
    if (!matches || !known) throw this.unmatchedLines();

    const ids = base.map((line) => wfirmaText(line.id));
    for (const line of corrections.flatMap(contents)) {
      const index = ids.indexOf(wfirmaParentId(line));
      if (index === -1 || !wfirmaText(line.id)) throw this.unmatchedLines();
      ids[index] = wfirmaText(line.id);
    }
    return ids;
  }

  private unmatchedLines(): WfirmaRefusedError {
    return new WfirmaRefusedError(
      'The document in wFirma differs from the copy in OpenLinker, for example because it was corrected there. Issue this correction in wFirma.'
    );
  }

  /** Midday of the document's own date: wFirma's creation time has no time zone. */
  private documentDay(invoice: WfirmaInvoice): Date {
    const day = new Date(`${wfirmaText(invoice.date)}T12:00:00Z`);
    return Number.isNaN(day.getTime()) ? new Date() : day;
  }

  private toResult(
    invoice: WfirmaInvoice,
    orderId: string,
    documentType: string,
    idempotencyKey: string | undefined,
    issuedAt: Date = new Date()
  ): IssueInvoiceResult {
    const now = new Date();
    const clearance = toClearance(invoice, issuedAt, now);
    return {
      record: new InvoiceRecord(
        randomUUID(),
        this.connectionId,
        orderId,
        WFIRMA_PROVIDER_TYPE,
        documentType,
        'issued',
        wfirmaText(invoice.id),
        invoice.fullnumber?.trim() || null,
        clearance.regulatoryStatus,
        clearance.clearanceReference ?? null,
        idempotencyKey ?? null,
        // The PDF is served through `getRegulatoryDocument('rendered')`.
        null,
        issuedAt,
        null,
        now,
        now
      ),
      ...(invoice.date
        ? { documentDates: { issueDate: invoice.date, saleDate: invoice.disposaldate ?? null } }
        : {}),
    };
  }
}
