/**
 * Invoicing Controller (#1119)
 *
 * HTTP REST surface for invoice issuance + reads. Composes the
 * `IssueInvoiceCommand` SERVER-SIDE from the core Order (the client never sends
 * buyer/lines); maps domain/adapter exceptions to operator-readable HTTP codes
 * without ever leaking internal/PII diagnostics.
 *
 * Also exposes the issued-document content snapshot
 * (`GET /invoices/:invoiceId/content`, §7.3 W2).
 *
 * Route ordering: the two-segment `/:invoiceId/upo` + `/:invoiceId/content` routes
 * are declared before the single-segment `/:invoiceId` so the more-specific
 * sub-resource paths always match first.
 *
 * THIN controller: reaches the orders context through `IOrderRecordService` and
 * the invoice projection through `IInvoiceService` — NEVER a repository port
 * (per architecture-overview.md § Cross-context dependencies in core).
 *
 * Also exposes the UPO download endpoint (#1224, epic #1142 C15): neutral by
 * design (ADR-026) — resolves the connection's `Invoicing` adapter, narrows to
 * the `RegulatoryDocumentReader` sub-capability, and streams back the document
 * blob without any KSeF/regime vocabulary.
 *
 * Guards are GLOBAL (auth.module APP_GUARD = JwtAuthGuard then RolesGuard), so
 * we never declare a redundant `@UseGuards(JwtAuthGuard)`. Writes carry their
 * own `@Roles('admin')` (#1357, mirroring the #1124 read-open/write-gated
 * pattern).
 *
 * **Reads are `@Roles('admin', 'operator', 'viewer')`, not `@AnyRole()` (#2413).**
 * They were `@AnyRole()` after #2079 — the honest declaration of their
 * then-audience. #2413 adds a fourth role, `packer`, and invoice content, PDFs
 * and UPO documents are not packer-facing: naming the three roles explicitly is
 * behaviourally identical for every user who exists today and excludes the new
 * one by construction. See
 * `docs/plans/implementation-plan-bench-packer-role-idle-lock-handover.md` § 2.3.
 *
 * The consequence is deliberate and is #2418's to absorb: the pack bench cannot
 * print an invoice through this register, and must reach the parcel's documents
 * through a WORK-scoped route instead. A narrow role reaching documents through
 * the work it is packing is the right shape; widening this register back would
 * undo #2413.
 *
 * @module apps/api/src/invoicing/http
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN, ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Param,
  ParseUUIDPipe,
  type PipeTransform,
  HttpCode,
  HttpStatus,
  Inject,

  Res,
  UnprocessableEntityException,

} from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation, ApiProduces, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { Response } from 'express';
import { assessInvoicePrintability } from '../../common/invoicing/assess-invoice-printability';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  invoiceDataInvalid,
  invoiceDocumentUnavailable,
  invoiceNotFound,
  invoiceNotFullyIssued,
  invoicingProviderUnavailable,
  orderNotFound,
  providerCapabilityUnsupported,
} from './invoicing-errors';
import { Logger } from '@openlinker/shared/logging';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../auth/auth.types';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
  AdapterNotFoundException,
  CapabilityNotSupportedException,
  CapabilityNotEnabledException,
} from '@openlinker/core/integrations';
import {
  INVOICE_SERVICE_TOKEN,
  INVOICE_ATTACHMENT_SERVICE_TOKEN,
  IInvoiceService,
  type IInvoiceAttachmentService,
  toIssueInvoiceCommand,
  InvalidBuyerProfileError,
  InvalidInvoiceLineError,
  UnsupportedPriceTreatmentError,
  DuplicateInvoiceRecordException,
  MissingTaxRateException,
  OrderAlreadyInvoicedException,
  OrderAlreadyHasFiscalReceiptException,
  InvoiceIssueContendedException,
  InvoiceRecordNotFoundException,
  MissingNumberingSeriesException,
  RegulatoryDocumentKindValues,
  UnsupportedRegulatoryDocumentKindError,
  RegulatoryDocumentNotReadyError,
  isRegulatoryDocumentReader,
  isRegulatoryVerificationLinkReader,
  isRegulatoryResubmitter,
  BuyerProfile,
  isBankAccountsReader,
  isBankAccountDefaultSetter,
  isPaymentMarker,
  PAYMENT_STATUS_REFRESH_SERVICE_TOKEN,
  IPaymentStatusRefreshService,
  normalizeShippingLineName,
  classifyInvoiceFailure,
  classifyInvoiceFailureMode,
  readAcknowledgementWarningCode,
  buildOriginalDocumentFromIssuedRecord,
  invoiceIdempotencyKey,
} from '@openlinker/core/invoicing';
import type {
  InvoiceRecord,
  IssueInvoiceCommand,
  InvoiceRecordFilters,
  OriginalDocumentSnapshot,
  TaxIdentifier,
  InvoicingPort,
  RegulatoryDocumentKind,
  RegulatoryClearanceResult,
  StoredDocument,
} from '@openlinker/core/invoicing';
import {
  decodeBuyerTaxIdColumn,
  ORDER_RECORD_SERVICE_TOKEN,
  ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
  type IOrderBundleDocumentService,
  INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN,
  type IInvoiceMarketplaceUploadService,
  IOrderDocumentEmailService,
  IOrderRecordService,
  IOrderRefundService,
  toLiveOrderIssuanceFacts,
  orderFromReadySnapshot,
  OrderSnapshotUnavailableError,
  buildOrderSummary,
} from '@openlinker/core/orders';
import type { Order, OrderRecord, OrderSummary } from '@openlinker/core/orders';
import {
  decideLiveOrderIssuance,
  DOCUMENT_EMAIL_DELIVERY_SERVICE_TOKEN,
  readDeliveryOnDocuments,
  readGiftDocumentSettings,
  DEFAULT_GIFT_LINE_FORM,
  SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
  type ISalesDocumentSettingsService,
  BundleSplitUnknownError,
  readZeroValueLineSupport,
  resolveDeliveryLine,
  type DeliveryOnDocumentsConfig,
  type GiftDocumentSettings,
  type IDocumentEmailDeliveryService,
  type LiveOrderIssuanceDecision,
  type ResolvedDeliveryLine,
} from '@openlinker/core/sales-documents';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import { normalizeBuyerTaxId } from './dto/buyer-tax-id.dto';
import { IssueInvoiceRequestDto } from './dto/issue-invoice-request.dto';
import { IssueCorrectionRequestDto } from './dto/issue-correction-request.dto';
import { GetInvoiceForOrderQueryDto } from './dto/get-invoice-for-order-query.dto';
import { ListInvoicesQueryDto } from './dto/list-invoices-query.dto';
import { InvoiceRecordResponseDto } from './dto/invoice-record-response.dto';
import { InvoiceAttachmentResponseDto } from './dto/invoice-attachment-response.dto';
import { InvoiceMarketplaceUploadResponseDto } from './dto/invoice-marketplace-upload-response.dto';
import { OrderSummaryProjectionDto } from '../../orders/http/dto/order-summary-projection.dto';
import { IssuedDocumentContentDto } from './dto/issued-document-content.dto';
import { PaginatedInvoicesResponseDto } from './dto/paginated-invoices-response.dto';
import { RetryInvoicesRequestDto } from './dto/retry-invoices-request.dto';
import { RetryInvoicesResponseDto } from './dto/retry-invoices-response.dto';
import type { RetryInvoiceResultDto } from './dto/retry-invoices-response.dto';
import { BulkIssueInvoicesRequestDto } from './dto/bulk-issue-invoices-request.dto';
import { BulkIssueInvoicesResponseDto } from './dto/bulk-issue-invoices-response.dto';
import type { BulkIssueInvoiceResultDto } from './dto/bulk-issue-invoices-response.dto';
import { BankAccountResponseDto } from './dto/bank-account-response.dto';
import { SendInvoiceEmailRequestDto } from './dto/send-invoice-email-request.dto';
import { SendInvoiceEmailResponseDto } from './dto/send-invoice-email-response.dto';
import { MarkInvoicePaidRequestDto } from './dto/mark-invoice-paid-request.dto';
import { toDocumentEmailException } from '../../common/http/document-email-refusal';
import { DocumentEmailDeliveryResponseDto } from './dto/document-email-delivery-response.dto';
import { Roles } from '../../auth/decorators/roles.decorator';

/** MIME → download-filename extension; the UPO is labelled by its real content type. */
const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'text/html': 'html',
};

function extensionForContentType(contentType: string): string {
  const mime = contentType.toLowerCase().split(';', 1)[0]?.trim() ?? '';
  return EXTENSION_BY_CONTENT_TYPE[mime] ?? 'bin';
}

/** Shared `:invoiceId` param pipe — 404 (not 400) on a malformed UUID, consistently across every route. */
function invoiceIdPipe(): ParseUUIDPipe {
  return new ParseUUIDPipe({ version: '4', errorHttpStatusCode: 404 });
}

/** Shared `:connectionId` param pipe — 400 on a malformed UUID, so a bad path id never reaches the DB uuid cast (#1313). */
function connectionIdPipe(): ParseUUIDPipe {
  return new ParseUUIDPipe({ version: '4' });
}

/**
 * `:accountId` param pipe — 400 on an empty/whitespace id (#1310 review). The
 * adapter already `encodeURIComponent`s the id before the provider PUT, so this
 * is a contract guard (a blank segment never reaches the provider), not the
 * injection defence, and it holds for any future `BankAccountDefaultSetter`.
 */
function accountIdPipe(): PipeTransform<string, string> {
  return {
    transform(value: string): string {
      if (typeof value !== 'string' || value.trim().length === 0) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'accountId must be a non-empty string',
          undefined,
          { fields: [{ path: 'accountId', code: 'isNotEmpty' }] },
        );
      }
      return value;
    },
  };
}

@ApiBearerAuth()
@ApiTags('invoicing')
@Controller()
export class InvoicingController {
  private readonly logger = new Logger(InvoicingController.name);

  constructor(
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoiceService: IInvoiceService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(PAYMENT_STATUS_REFRESH_SERVICE_TOKEN)
    private readonly paymentStatusRefreshService: IPaymentStatusRefreshService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(ORDER_REFUND_SERVICE_TOKEN)
    private readonly refunds: IOrderRefundService,
    @Inject(INVOICE_ATTACHMENT_SERVICE_TOKEN)
    private readonly attachments: IInvoiceAttachmentService,
    @Inject(INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN)
    private readonly marketplaceUploads: IInvoiceMarketplaceUploadService,
    @Inject(ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN)
    private readonly documentEmails: IOrderDocumentEmailService,
    @Inject(DOCUMENT_EMAIL_DELIVERY_SERVICE_TOKEN)
    private readonly documentEmailDeliveries: IDocumentEmailDeliveryService,
    @Inject(ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN)
    private readonly orderBundleDocuments: IOrderBundleDocumentService,
    @Inject(SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN)
    private readonly salesDocumentSettings: ISalesDocumentSettingsService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('connections/:connectionId/bank-accounts')
  @ApiOperation({
    summary: "List the connection's provider bank accounts (#1303 follow-up)",
    description:
      "Resolves the connection's Invoicing adapter and, if it implements BankAccountsReader, " +
      "returns the seller's payable bank accounts (e.g. for picking one to stamp on Transfer " +
      'invoices). 501 when the adapter has no bank-account concept.',
  })
  @ApiResponse({ status: 200, type: [BankAccountResponseDto] })
  @ApiResponse({ status: 404, description: 'Connection not found or has no Invoicing adapter' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement BankAccountsReader' })
  @ApiResponse({ status: 502, description: 'Invoicing provider unavailable or call failed' })
  async getBankAccounts(
    @Param('connectionId', connectionIdPipe()) connectionId: string,
  ): Promise<BankAccountResponseDto[]> {
    const adapter = await this.resolveInvoicingAdapter(connectionId);
    if (!isBankAccountsReader(adapter)) {
      throw providerCapabilityUnsupported(
        'BankAccountsReader',
        `Adapter for connection ${connectionId} does not implement BankAccountsReader`,
        connectionId,
      );
    }
    try {
      const accounts = await adapter.listBankAccounts();
      return accounts.map((account) => ({
        id: account.id,
        accountNumber: account.accountNumber,
        bankName: account.bankName,
        isDefault: account.isDefault,
      }));
    } catch (error) {
      throw this.toProviderBadGateway(error, 'listBankAccounts', connectionId);
    }
  }

  @Roles('admin')
  @Post('connections/:connectionId/bank-accounts/:accountId/default')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Mark a bank account as the provider's default (#1303 follow-up)",
    description:
      "Resolves the connection's Invoicing adapter and, if it implements " +
      'BankAccountDefaultSetter, marks accountId as the default with the provider (e.g. ' +
      "inFakt's own account settings) — keeps the provider's default in sync with the " +
      "account OpenLinker stamps on Transfer invoices. 501 when the adapter doesn't support it.",
  })
  @ApiResponse({ status: 204, description: 'Default account updated' })
  @ApiResponse({ status: 404, description: 'Connection not found or has no Invoicing adapter' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement BankAccountDefaultSetter' })
  @ApiResponse({ status: 502, description: 'Invoicing provider unavailable or call failed' })
  async setDefaultBankAccount(
    @Param('connectionId', connectionIdPipe()) connectionId: string,
    @Param('accountId', accountIdPipe()) accountId: string,
  ): Promise<void> {
    const adapter = await this.resolveInvoicingAdapter(connectionId);
    if (!isBankAccountDefaultSetter(adapter)) {
      throw providerCapabilityUnsupported(
        'BankAccountDefaultSetter',
        `Adapter for connection ${connectionId} does not implement BankAccountDefaultSetter`,
        connectionId,
      );
    }
    try {
      await adapter.setDefaultBankAccount(accountId);
    } catch (error) {
      throw this.toProviderBadGateway(error, 'setDefaultBankAccount', connectionId);
    }
  }

  /**
   * Resolve the connection's Invoicing adapter for the bank-account proxy
   * endpoints. `AdapterNotFoundException` → 502 (provider unavailable),
   * mirroring the issuance path's mapping, instead of surfacing as a generic
   * 500; connection / capability-configuration errors propagate uncaught for
   * the global filter to classify (404 etc.).
   */
  private async resolveInvoicingAdapter(connectionId: string): Promise<InvoicingPort> {
    try {
      return await this.integrationsService.getCapabilityAdapter<InvoicingPort>(
        connectionId,
        'Invoicing',
      );
    } catch (error) {
      if (error instanceof AdapterNotFoundException) {
        throw invoicingProviderUnavailable();
      }
      throw error;
    }
  }

  /**
   * Resolve the connection's optional operator-supplied shipping-line label
   * (#1562) to thread into `toIssueInvoiceCommand`. Country-agnostic (ADR-026):
   * core forwards an opaque operator string, never a language it chose, and
   * never switches on `platformType`. Narrowed to a non-empty string so a
   * non-string / blank JSONB value defers to the mapper's neutral
   * `SHIPPING_LINE_NAME` default. Resilient by design: any connection-lookup
   * failure returns `undefined` (neutral label) rather than breaking issuance -
   * the adapter resolution downstream is the authoritative connection gate.
   */
  private async resolveShippingLineName(connectionId: string): Promise<string | undefined> {
    try {
      const connection = await this.connectionPort.get(connectionId);
      // Shared coercion with the core auto-issue reader so the two narrowings
      // cannot drift (#1565 review).
      return normalizeShippingLineName(connection.config.invoicing?.shippingLineName);
    } catch (error) {
      // Silent fallback is intentional and safe: issuance must never break on a
      // label lookup (the downstream getCapabilityAdapter is the authoritative
      // connection gate). Log at debug so an unexpected connection-read failure
      // is still observable rather than swallowed entirely.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Shipping-line label lookup failed for connection ${connectionId}; using neutral default: ${message}`,
      );
      return undefined;
    }
  }

  /**
   * The Invoicing adapter's `ZeroValueLineSupport` declaration (#3930), so a
   * manual or re-issued document is composed exactly as the auto-issued one.
   * `undefined` means the adapter declares nothing OR could not be resolved; the
   * failure is logged and never fails the request. `cache` keeps a batch to one
   * resolution per document connection.
   */
  private async resolveAcceptsZeroValueLine(
    connectionId: string,
    cache?: Map<string, boolean | undefined>,
  ): Promise<boolean | undefined> {
    if (cache?.has(connectionId)) return cache.get(connectionId);
    let answer: boolean | undefined;
    try {
      answer = readZeroValueLineSupport(
        await this.integrationsService.getCapabilityAdapter<InvoicingPort>(
          connectionId,
          'Invoicing',
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Could not resolve connection ${connectionId}'s Invoicing adapter for its zero-value line ` +
          `declaration; a gift is composed as if undeclared: ${
            error instanceof Error ? error.name : 'UnknownError'
          }`,
      );
    }
    cache?.set(connectionId, answer);
    return answer;
  }

  /**
   * The gift settings the order-source connection chose (#3930), defaults when
   * the lookup fails: a failed read must never break issuance.
   */
  private async resolveGiftSettings(sourceConnectionId: string): Promise<GiftDocumentSettings> {
    const globalForm = await this.salesDocumentSettings
      .getGiftDocumentForm()
      .then((setting) => ({ form: setting.form, unitPrice: setting.unitPrice }))
      .catch((error: unknown) => {
        this.logger.warn(
          `The saved gift document form could not be read; the code default applies, which may ` +
            `differ from the operator's setting: ${error instanceof Error ? error.message : String(error)}`,
        );
        return { form: DEFAULT_GIFT_LINE_FORM, unitPrice: null };
      });
    try {
      const source = await this.connectionPort.get(sourceConnectionId);
      return readGiftDocumentSettings(source.config, globalForm.form, globalForm.unitPrice);
    } catch (error) {
      this.logger.debug(
        `Gift settings lookup failed for connection ${sourceConnectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return readGiftDocumentSettings(undefined, globalForm.form, globalForm.unitPrice);
    }
  }

  /**
   * Resolve the delivery line for an order (#3905, ADR-082): the order-source
   * connection's per-country settings, then the invoicing connection's legacy
   * label (#1562), then the neutral default. Resilient like the lookups beside
   * it - a failed source read degrades to the legacy label, never breaks issuance.
   */
  private async resolveDeliveryLineFor(
    order: Order,
    sourceConnectionId: string,
    invoicingConnectionId: string,
  ): Promise<ResolvedDeliveryLine> {
    const legacyName = await this.resolveShippingLineName(invoicingConnectionId);
    let deliveryConfig: DeliveryOnDocumentsConfig | null = null;
    try {
      const source = await this.connectionPort.get(sourceConnectionId);
      deliveryConfig = readDeliveryOnDocuments(source.config);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Delivery settings lookup failed for connection ${sourceConnectionId}; using legacy label: ${message}`,
      );
    }
    return resolveDeliveryLine(deliveryConfig, {
      countryIso2: order.shippingAddress?.country,
      methodId: order.shipping?.methodId,
      legacyName,
    });
  }

  /**
   * Resolve the order's originating connection `platformType` (#1694) to thread
   * onto the issuance command's `source` numbering axis. Country-agnostic
   * (ADR-026): a neutral opaque string, never a hardcoded marketplace name.
   * Resilient by design: any lookup failure returns `undefined` (the source axis
   * is simply not applied) rather than breaking issuance — the per-source route
   * degrades gracefully to a source-wildcard route.
   */
  private async resolveSourcePlatformType(
    sourceConnectionId: string,
  ): Promise<string | undefined> {
    try {
      const connection = await this.connectionPort.get(sourceConnectionId);
      const platformType = connection.platformType.trim();
      return platformType.length > 0 ? platformType : undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Source platformType lookup failed for connection ${sourceConnectionId}; ` +
          `per-source numbering axis not applied: ${message}`,
      );
      return undefined;
    }
  }

  /**
   * These endpoints are pure provider proxies, so a live provider call
   * failing is upstream trouble, not a server bug — map it to 502 with a
   * generic message. Provider error text is logged, never returned (same PII
   * posture as `toHttpException`) — but `sendByEmail` in particular emails
   * buyers, so a provider error can itself embed the buyer's address (e.g.
   * "inFakt 500: buyer bob@secret.pl"). Email-shaped substrings are scrubbed
   * before the message ever reaches the logger, and the optional `contextId`
   * (invoice/connection id) lets an operator correlate the log line without
   * needing the raw provider text.
   */
  private toProviderBadGateway(error: unknown, operation: string, contextId?: string): Error {
    const message = error instanceof Error ? error.message : String(error);
    // Best-effort PII scrub for logging hygiene, not exhaustive RFC 5322
    // validation — quoted-string / special-character local-parts won't match.
    const scrubbed = message.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[redacted-email]');
    const suffix = contextId ? ` (${contextId})` : '';
    this.logger.warn(`Invoicing provider ${operation} failed${suffix}: ${scrubbed}`);
    return codedHttpError(
      HttpStatus.BAD_GATEWAY,
      'INVOICING_PROVIDER_REQUEST_FAILED',
      'Invoicing provider request failed',
    );
  }

  @Roles('admin')
  @Post('invoices')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Manually issue or re-issue an invoice for an order',
    description:
      'Composes the IssueInvoiceCommand server-side from the order and delegates to IInvoiceService. Re-issue reuses the service idempotency semantics.',
  })
  @ApiResponse({ status: 201, description: 'Invoice issued', type: InvoiceRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 409, description: 'Invoice already issued or in progress' })
  @ApiResponse({ status: 422, description: 'Provider rejected the request' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async issueInvoice(@Body() dto: IssueInvoiceRequestDto): Promise<InvoiceRecordResponseDto> {
    // Load the core order record through the orders service seam (never the repo).
    const record = await this.orders.getOrderRecord(dto.orderId);
    if (!record) {
      throw orderNotFound(dto.orderId);
    }

    // AC-5 re-issue gate. Read the order's CURRENT invoice projection on this
    // connection (single-row primitive — not the list query). Allow issuance
    // only when there is no record yet ("not issued") or the prior attempt
    // `failed`; reject `issued` (already done) and an in-progress attempt —
    // `pending`, or `issuing` under a LIVE CAS lease (#1200) — as 409.
    const existing = await this.invoiceService.getInvoice({
      orderId: dto.orderId,
      connectionId: dto.connectionId,
    });
    if (existing) {
      if (existing.status === 'issued') {
        throw codedHttpError(
          HttpStatus.CONFLICT,
          'INVOICE_ALREADY_ISSUED',
          `Invoice already issued for order: ${dto.orderId}`,
          { orderId: dto.orderId },
        );
      }
      // `pending` (intent persisted, not yet claimed) and a LIVE `issuing` lease
      // (an attempt currently crossing the provider boundary) are both "in
      // progress". A re-issue must NOT be reported as a fresh 201 success while an
      // original attempt is in flight (#1200) — surface 409 so the caller retries
      // later. An EXPIRED `issuing` lease falls through: it is re-claimable below.
      if (existing.status === 'pending' || existing.isLeaseLive(new Date())) {
        throw codedHttpError(
          HttpStatus.CONFLICT,
          'INVOICE_ISSUE_IN_PROGRESS',
          `Invoice issuance already in progress for order: ${dto.orderId}`,
          { orderId: dto.orderId },
        );
      }
    }

    // DEF-26: a cancelled or fully refunded order is not invoiced by default -
    // but a person issuing by hand may know better (OpenLinker suggests, the
    // operator decides), so the refusal names the code to acknowledge.
    const liveDecision = await this.decideLiveIssuance(record);
    if (
      liveDecision.kind === 'block' &&
      !(dto.acknowledgeWarnings ?? []).includes(liveDecision.reason)
    ) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        liveDecision.reason === 'order-cancelled' ? 'ORDER_CANCELLED' : 'ORDER_FULLY_REFUNDED',
        liveDecision.reason === 'order-cancelled'
          ? 'This order is cancelled. Confirm to issue an invoice for it anyway.'
          : 'This order is fully refunded. Confirm to issue an invoice for it anyway.',
        { warningCode: liveDecision.reason },
        { error: 'OrderNotIssuable', warningCode: liveDecision.reason },
      );
    }

    // Rehydrate the typed Order and compose the command server-side. The client
    // never supplies buyer/lines — they are derived from the order snapshot.
    const order = this.rehydrateOrder(record.internalOrderId, record);

    // Idempotency key selection. A caller-supplied key passes through verbatim
    // (the only way to reuse a SPECIFIC prior row through the service's
    // findByIdempotencyKey retry path, R2/R3).
    //
    // For a KEYLESS re-issue over a prior `failed` row we reuse that row's OWN
    // idempotencyKey when it carried one. We do NOT synthesize a brand-new key:
    // a first keyless issue persists the failed row with idempotencyKey=null
    // (invoice.service.ts), and the service dedups EXCLUSIVELY via
    // findByIdempotencyKey(connectionId, key) — a synthetic key the failed row
    // never carried would miss it and start a fresh attempt (a second provider
    // call + a duplicate row), contradicting AC-5's "re-issue reuses the
    // service's idempotency semantics". When the failed row is itself keyless
    // there is nothing to dedup against, so the re-issue is necessarily a fresh
    // keyless attempt (R1) — callers needing exactly-once must supply a key.
    const idempotencyKey =
      dto.idempotencyKey ??
      (existing && existing.status === 'failed' && existing.idempotencyKey !== null
        ? existing.idempotencyKey
        : undefined);

    await this.salesSpaceScope.assertMayWorkTogether(record.sourceConnectionId, dto.connectionId);

    // #1562: thread the connection's operator-supplied shipping-line label into
    // the mapper (ADR-026 neutral - core forwards an opaque string). Blank/absent
    // defers to the mapper's neutral `SHIPPING_LINE_NAME` default.
    const deliveryLine = await this.resolveDeliveryLineFor(
      order,
      record.sourceConnectionId,
      dto.connectionId,
    );
    // #1694: resolve the order-origin platformType for the per-source numbering axis.
    const source = await this.resolveSourcePlatformType(record.sourceConnectionId);

    let command: IssueInvoiceCommand;
    try {
      command = toIssueInvoiceCommand({
        order,
        connectionId: dto.connectionId,
        buyerTaxId: this.toTaxIdentifier(dto.buyerTaxId),
        documentType: dto.documentType,
        idempotencyKey,
        deliveryLine,
        ...(await this.resolveGiftSettings(record.sourceConnectionId)),
        bundleDocument: await this.orderBundleDocuments.resolveForDocuments(
          record,
          record.sourceConnectionId,
        ),
        acceptsZeroValueLine: await this.resolveAcceptsZeroValueLine(dto.connectionId),
        source,
        // #2245 review: a pre-rollout order is exempt from the write-path
        // tax-rate guard, so the marker has to reach the command on the MANUAL
        // route too - this endpoint is exactly where an operator releases an
        // order the auto path skipped.
        taxRateEra: record.taxRateEra,
        // #1580: operator-supplied buyer classification → provider JST/GV.
        buyerIsPublicSectorEntity: dto.buyerIsPublicSectorEntity,
        buyerIsTaxGroupMember: dto.buyerIsTaxGroupMember,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }
    if (dto.acknowledgeWarnings?.length) {
      command = { ...command, acknowledgedWarnings: dto.acknowledgeWarnings };
    }
    command = this.withOperatorClassification(command, dto);

    // #3960: re-issuing over a REFUSED invoice starts the next attempt under
    // its own key (and takes over its number). Re-sending under the refused key
    // reaches a provider that answers it with the document it already refused.
    // A caller-supplied key keeps its exact-row semantics.
    const retryOf =
      dto.idempotencyKey === undefined && existing?.isReattemptableFailure === true
        ? existing.id
        : undefined;

    let issued: InvoiceRecord;
    try {
      issued =
        retryOf !== undefined
          ? await this.invoiceService.issueInvoice(command, { retryOf })
          : await this.invoiceService.issueInvoice(command);
    } catch (error) {
      throw this.toHttpException(error);
    }
    await this.clearSalesDocumentBlock(dto.orderId);
    if (issued.status === 'issued') {
      // #3549: best-effort and never throws - the document is already committed.
      await this.marketplaceUploads.enqueueUpload(issued.id);
    }
    return this.toDto(issued);
  }

  /**
   * Clear a persisted auto-issue block after a MANUAL issuance succeeded (#2100).
   *
   * The auto path needs no equivalent: the gate is level-evaluated, so the same
   * transition that enqueues the job reports `null` and `OrderIngestionService`
   * writes the clear. The manual path has no such transition — an operator who
   * sets a primary and then issues by hand would otherwise leave "No primary"
   * badged on an order that now carries an invoice.
   *
   * Best-effort: an invoice really was issued, so a failure to tidy the badge must
   * never turn a 201 into a 500. The next order transition re-decides it anyway.
   *
   * Clears the block ONLY (#3186 review). This path knows nothing about which
   * routing rule chose the document kind, so it passes `preserve` rather than
   * `null`: writing `null` here would drop "Why this kind?" off the order panel
   * on the most ordinary configuration there is (`parseTriggerModel` defaults to
   * `manual`, so rule decides -> gate blocks -> operator issues by hand), and
   * the next unrelated transition would put it straight back. A surface fact
   * that flaps on an unrelated action is worse than one that is simply absent.
   */
  private async clearSalesDocumentBlock(orderId: string): Promise<void> {
    try {
      await this.orders.markSalesDocumentBlock(orderId, null, { action: 'preserve' });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Failed to clear the sales-document block after issuing (swallowed): ` +
          `error=${errorName} orderId=${orderId}`,
      );
    }
  }

  @Roles('admin')
  @Post('invoices/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Batch re-attempt failed invoice issuances',
    description:
      'Re-attempts ONLY records that are retry-eligible (status=failed AND ' +
      'failureMode=rejected — a terminal rejection where the provider created no ' +
      'document). Issued / issuing / pending / in-doubt / unknown ids are skipped ' +
      'server-side with a neutral per-id reason, never re-issued. Reuses the ' +
      'single-invoice issue/retry primitive per id (no parallel bulk pipeline). ' +
      'At most 100 ids per request. Returns a per-id outcome summary.',
  })
  @ApiResponse({ status: 200, description: 'Per-id retry summary', type: RetryInvoicesResponseDto })
  @ApiResponse({ status: 400, description: 'Validation error (empty array, non-UUID ids, or batch > 100)' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async retryInvoices(@Body() dto: RetryInvoicesRequestDto): Promise<RetryInvoicesResponseDto> {
    // De-duplicate ids while preserving first-seen order so a caller that repeats
    // an id gets ONE outcome and the same id is never re-attempted twice in a
    // single request (a second attempt could cross the provider boundary again).
    const uniqueIds = [...new Set(dto.invoiceIds)];

    const results: RetryInvoiceResultDto[] = [];
    const zeroLineCache = new Map<string, boolean | undefined>();
    for (const invoiceId of uniqueIds) {
      results.push(await this.retryOne(invoiceId, zeroLineCache));
    }

    const retried = results.filter((r) => r.outcome === 'retried').length;
    return { retried, skipped: results.length - retried, results };
  }

  /**
   * Re-attempt a SINGLE invoice record by id, reusing the exact issue/retry
   * primitive the manual `POST /invoices` endpoint uses. Server-side eligibility
   * gate (NEVER re-issues a non-eligible record):
   *   - record not found                          -> skipped (not-found).
   *   - NOT `isReattemptableFailure`              -> skipped (status/<failureMode>):
   *     this excludes `issued`, `issuing`, `pending`, and `in-doubt` `failed` rows.
   *   - eligible (`failed` + `rejected`)          -> rebuild the command from the
   *     order snapshot (reusing the record's own idempotencyKey so the service
   *     resumes THAT row, R2/R3) and call `issueInvoice`. A provider re-rejection
   *     or rehydration failure is captured as `skipped` with a neutral reason — it
   *     must NOT abort the rest of the batch, and the raw provider/PII text is
   *     never returned.
   *
   * The buyer tax id is NOT recoverable from the `InvoiceRecord` projection (it is
   * supplied per-request to the single endpoint and not persisted), so the rebuilt
   * command derives the buyer from the order snapshot alone (`buyerTaxId: null`),
   * matching a keyless re-issue through `POST /invoices`.
   */
  private async retryOne(
    invoiceId: string,
    zeroLineCache: Map<string, boolean | undefined>,
  ): Promise<RetryInvoiceResultDto> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      return { id: invoiceId, outcome: 'skipped', reason: 'Invoice record not found.' };
    }
    if (!record.isReattemptableFailure) {
      return {
        id: invoiceId,
        outcome: 'skipped',
        reason: `Not retry-eligible (status=${record.status}, failureMode=${record.failureMode ?? 'none'}).`,
      };
    }

    const orderRecord = await this.orders.getOrderRecord(record.orderId);
    if (!orderRecord) {
      return {
        id: invoiceId,
        outcome: 'skipped',
        reason: 'The order backing this invoice is no longer available.',
      };
    }

    try {
      // The issuer may have moved to another sales space since the first attempt (ADR-093).
      await this.salesSpaceScope.assertMayWorkTogether(orderRecord.sourceConnectionId, record.connectionId);
      // Use the OrderRecord's own internalOrderId for the rehydration error
      // message, matching the single-issue path's argument (record.orderId is the
      // same value, but this keeps the two call sites consistent).
      const order = this.rehydrateOrder(orderRecord.internalOrderId, orderRecord);
      const command = toIssueInvoiceCommand({
        order,
        connectionId: record.connectionId,
        // The projection does not persist the scheme-tagged buyer tax id; rebuild
        // from the order snapshot alone (matches a keyless single re-issue).
        buyerTaxId: null,
        // Pass the record's neutral documentType through when it carried one
        // (''/empty means "let the adapter derive it", as on the pending row).
        documentType: record.documentType.length > 0 ? record.documentType : undefined,
        // Reuse the record's OWN key so the service resumes THIS row rather than
        // starting a fresh attempt (R2/R3, exactly-once dedup).
        idempotencyKey: record.idempotencyKey ?? undefined,
        // #1562: same operator-supplied shipping-line label as the single-issue path.
        deliveryLine: await this.resolveDeliveryLineFor(
          order,
          orderRecord.sourceConnectionId,
          record.connectionId,
        ),
        ...(await this.resolveGiftSettings(orderRecord.sourceConnectionId)),
        bundleDocument: await this.orderBundleDocuments.resolveForDocuments(
          orderRecord,
          orderRecord.sourceConnectionId,
        ),
        acceptsZeroValueLine: await this.resolveAcceptsZeroValueLine(
          record.connectionId,
          zeroLineCache,
        ),
        // #1694: same per-source numbering axis as the single-issue path.
        source: await this.resolveSourcePlatformType(orderRecord.sourceConnectionId),
        // #2245 review: same pre-rollout exemption as the single-issue path.
        taxRateEra: orderRecord.taxRateEra,
      });
      // #3960: the retry is the NEXT attempt of this refused record, under its
      // own key; the service resumes an existing successor instead of starting
      // a third attempt.
      const attempt = await this.invoiceService.issueInvoice(command, { retryOf: record.id });
      await this.clearSalesDocumentBlock(record.orderId);
      return { id: invoiceId, outcome: 'retried', recordId: attempt.id };
    } catch (error) {
      // A re-rejection / rehydration failure for ONE id must not abort the batch.
      // Log the bounded internal diagnostic with a correlation id; surface only a
      // neutral, PII-free reason referencing that id.
      const correlationId = `inv-retry-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      this.logger.warn(
        `Batch retry failed for invoice ${invoiceId} (${correlationId}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return {
        id: invoiceId,
        outcome: 'skipped',
        reason: `Re-attempt failed; surfaced for manual review (correlationId: ${correlationId}).`,
      };
    }
  }

  @Roles('admin')
  @Post('invoices/bulk-issue')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Bulk-issue invoices for a list of orders (#1355)',
    description:
      'Issues invoices for a set of order ids on one invoicing connection, fanning ' +
      'out over the SAME single-order issue primitive `POST /invoices` composes (no ' +
      'parallel bulk pipeline). Idempotent per (connection, order) via the ' +
      'deterministic key `invoice:{connectionId}:{orderId}` (same key the auto-issue ' +
      'trigger uses), so a re-submitted batch does not double-issue. Orders already ' +
      'issued / in progress are skipped; a per-order failure is captured without ' +
      'aborting the rest. At most 100 order ids per request. Returns a per-id summary ' +
      '(partial-completion feedback). The provider adapter self-paces its own per-hour ' +
      'rate-limit ceilings (#1594), so a large batch throttles itself rather than ' +
      'relying solely on reactive backoff.',
  })
  @ApiResponse({ status: 200, description: 'Per-id issue summary', type: BulkIssueInvoicesResponseDto })
  @ApiResponse({ status: 400, description: 'Validation error (empty array, blank ids, or batch > 100)' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async bulkIssueInvoices(
    @Body() dto: BulkIssueInvoicesRequestDto,
  ): Promise<BulkIssueInvoicesResponseDto> {
    // De-duplicate ids while preserving first-seen order so a caller that repeats
    // an id gets ONE outcome and the same order is never issued twice in a single
    // request (each attempt could otherwise re-cross the provider boundary).
    const uniqueOrderIds = [...new Set(dto.orderIds)];

    const results: BulkIssueInvoiceResultDto[] = [];
    const zeroLineCache = new Map<string, boolean | undefined>();
    for (const orderId of uniqueOrderIds) {
      results.push(await this.issueOneForOrder(dto.connectionId, orderId, zeroLineCache));
    }

    const issued = results.filter((r) => r.outcome === 'issued').length;
    const skipped = results.filter((r) => r.outcome === 'skipped').length;
    // Partial-completion feedback (#1594): every id is processed and reported
    // per-outcome (no all-or-nothing), with `total` as the progress denominator.
    // Live streaming progress for very large batches is a documented follow-up;
    // the max-100 cap bounds the synchronous call duration until then.
    return {
      total: results.length,
      issued,
      skipped,
      failed: results.length - issued - skipped,
      results,
    };
  }

  /**
   * Issue an invoice for a SINGLE order on the given connection, reusing the exact
   * issue primitive `POST /invoices` composes (`toIssueInvoiceCommand` +
   * `invoiceService.issueInvoice`). Never throws — every branch, including the
   * order/invoice lookups, is inside the try so an infra blip on any one id
   * cannot abort the batch:
   *   - order record not found                    -> failed (not-found).
   *   - existing invoice `issued`                 -> skipped (already issued),
   *     carrying the existing row's id — the idempotent path.
   *   - existing `pending` / LIVE `issuing` lease  -> skipped (in progress).
   *   - otherwise (`failed` / expired lease / none) -> rebuild the command from the
   *     order snapshot and issue, keyed by the deterministic
   *     `invoice:{connectionId}:{orderId}` so a re-submitted batch resumes/dedups
   *     THAT row rather than double-issuing.
   *
   * The buyer tax id is NOT supplied per-order in a bulk request (mirrors a keyless
   * single re-issue), so the rebuilt command derives the buyer from the order
   * snapshot alone (`buyerTaxId: null`). A `DuplicateInvoiceRecordException` (a
   * concurrent bulk/auto-issue race on the same deterministic key) is semantically
   * "already in progress" and reported `skipped`, not `failed`. Any other
   * rehydration failure or provider rejection is captured as `failed` with a
   * neutral, PII-free correlation id — the raw provider/PII text is never returned.
   */
  private async issueOneForOrder(
    connectionId: string,
    orderId: string,
    zeroLineCache: Map<string, boolean | undefined>,
  ): Promise<BulkIssueInvoiceResultDto> {
    try {
      const record = await this.orders.getOrderRecord(orderId);
      if (!record) {
        return { orderId, outcome: 'failed', reason: 'Order not found.' };
      }

      // Re-issue gate — same semantics as the single `POST /invoices` endpoint,
      // but downgraded from a thrown 409 to a per-id `skipped` so the batch
      // continues.
      const existing = await this.invoiceService.getInvoice({ orderId, connectionId });
      if (existing) {
        if (existing.status === 'issued') {
          return {
            orderId,
            outcome: 'skipped',
            invoiceId: existing.id,
            reason: 'An invoice is already issued for this order.',
          };
        }
        if (existing.status === 'pending' || existing.isLeaseLive(new Date())) {
          return { orderId, outcome: 'skipped', reason: 'Invoice issuance is already in progress.' };
        }
      }

      // DEF-26: a batch never asks, so a cancelled or fully refunded order is
      // skipped and named; the operator can still issue it one by one.
      const liveDecision = await this.decideLiveIssuance(record);
      if (liveDecision.kind === 'block') {
        return {
          orderId,
          outcome: 'skipped',
          reason:
            liveDecision.reason === 'order-cancelled'
              ? 'The order is cancelled.'
              : 'The order is fully refunded.',
        };
      }

      await this.salesSpaceScope.assertMayWorkTogether(record.sourceConnectionId, connectionId);
      const order = this.rehydrateOrder(record.internalOrderId, record);
      // Deterministic per-(connection, order) key — the same key the auto-issue
      // trigger uses. Threading it into the service's exactly-once dedup gate is
      // what makes a re-submitted batch idempotent (an already-issued row is
      // returned verbatim; an in-flight one is not double-attempted).
      const idempotencyKey = invoiceIdempotencyKey(connectionId, orderId);
      const command = toIssueInvoiceCommand({
        order,
        connectionId,
        // Bulk requests carry no per-order buyer tax id; derive from the order
        // snapshot alone (matches a keyless single re-issue).
        buyerTaxId: null,
        idempotencyKey,
        // #1562: same operator-supplied shipping-line label as the single-issue path.
        deliveryLine: await this.resolveDeliveryLineFor(
          order,
          record.sourceConnectionId,
          connectionId,
        ),
        ...(await this.resolveGiftSettings(record.sourceConnectionId)),
        bundleDocument: await this.orderBundleDocuments.resolveForDocuments(
          record,
          record.sourceConnectionId,
        ),
        acceptsZeroValueLine: await this.resolveAcceptsZeroValueLine(connectionId, zeroLineCache),
        // #1694: same per-source numbering axis as the single-issue path.
        source: await this.resolveSourcePlatformType(record.sourceConnectionId),
        // #2245 review: same pre-rollout exemption as the single-issue path.
        taxRateEra: record.taxRateEra,
      });
      // #3960: a refused invoice is retried as its next attempt, not re-sent
      // under the refused key.
      const issued =
        existing?.isReattemptableFailure === true
          ? await this.invoiceService.issueInvoice(command, { retryOf: existing.id })
          : await this.invoiceService.issueInvoice(command);
      await this.clearSalesDocumentBlock(orderId);
      return { orderId, outcome: 'issued', invoiceId: issued.id };
    } catch (error) {
      if (error instanceof OrderAlreadyInvoicedException) {
        // #2047: the order is invoiced on ANOTHER connection. Not a failure of this
        // batch — the document exists (or may exist), so one sale still has one
        // invoice. Report it as `skipped` with a neutral reason naming the
        // connection that holds it, exactly like the already-issued branch above.
        //
        // `invoiceId` is deliberately NOT set: the DTO documents it as the record
        // this batch's connection issued, and the blocking record lives on a
        // DIFFERENT one. A caller resolving it against the batch connection would
        // look the id up in the wrong place, so the ids go in the neutral `reason`
        // where they read as provenance rather than as this batch's output.
        return {
          orderId,
          outcome: 'skipped',
          reason:
            `An invoice for this order already exists on connection ${error.issuingConnectionId} ` +
            `(invoice ${error.blockingInvoiceId}, status ${error.blockingStatus}).`,
        };
      }
      if (error instanceof OrderAlreadyHasFiscalReceiptException) {
        // #2157, ADR-041 §3a/3b: the order already has a fiscal RECEIPT (a
        // different document kind) on a fiscalization connection. Same
        // `skipped` treatment as the already-invoiced branch above — one sale
        // still has one originating document.
        return {
          orderId,
          outcome: 'skipped',
          reason:
            `A fiscal receipt for this order already exists on connection ` +
            `${error.registeringConnectionId} (registration ${error.blockingRecordId}, ` +
            `status ${error.blockingStatus}).`,
        };
      }
      if (error instanceof MissingTaxRateException) {
        // #2248: a NAMED ineligibility, not a batch failure. The order cannot be
        // invoiced by anyone until the rate is added in the shop, so pointing an
        // operator at "retry" or at manual review would waste the click - the
        // pattern bulk dispatch already uses for `source_deleted`.
        return {
          orderId,
          outcome: 'skipped',
          reason: error.message,
        };
      }
      if (error instanceof InvoiceIssueContendedException) {
        // #2047: a concurrent issuance holds this order's lock and has persisted
        // nothing yet. Nothing was issued BY THIS ATTEMPT and the peer is about
        // to produce the document, so this is "already in progress", not a batch
        // failure — same treatment as the duplicate-key race below, and
        // deliberately NOT the `failed` + manual-review branch, which would
        // point an operator at a non-problem.
        return {
          orderId,
          outcome: 'skipped',
          reason: 'Invoice issuance is already in progress; nothing was issued by this attempt.',
        };
      }
      if (error instanceof DuplicateInvoiceRecordException) {
        // Belt-and-suspenders. The primary dedup on the deterministic
        // `invoice:{connectionId}:{orderId}` key happens INSIDE
        // `InvoiceService.issueInvoice`: its read-gate resolves an existing
        // same-key row (returning an `issued` one verbatim, resuming a
        // non-terminal one), and a create-race is normally swallowed there too —
        // the service catches the duplicate, re-reads the winner, and resumes it.
        // This catch only fires in the residual race where that internal re-read
        // can't resolve a winner and the exception propagates. It is still
        // "already in progress/done", not a failure, and no double-issue results
        // either way, so report it as `skipped`.
        return {
          orderId,
          outcome: 'skipped',
          reason: 'Invoice issuance is already in progress.',
        };
      }
      // A rejection / rehydration / lookup failure for ONE order must not abort
      // the batch. Log the bounded internal diagnostic with a correlation id;
      // surface only a neutral, PII-free reason.
      const correlationId = `inv-bulk-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      this.logger.warn(
        `Bulk issue failed for order ${orderId} (${correlationId}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return {
        orderId,
        outcome: 'failed',
        reason: `Issuance failed; surfaced for manual review (correlationId: ${correlationId}).`,
      };
    }
  }

  @Roles('admin')
  @Post('invoices/:invoiceId/correct')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Issue a correction of an already-issued invoice',
    description:
      'Issues a correcting document (faktura korygująca / credit-note) for the invoice ' +
      'identified by :invoiceId. The original InvoiceRecord is resolved server-side to ' +
      'extract connectionId, orderId, and originalProviderInvoiceId. Requires the ' +
      'connection adapter to implement the CorrectionIssuer sub-capability.',
  })
  @ApiResponse({ status: 201, description: 'Correction invoice issued', type: InvoiceRecordResponseDto })
  @ApiResponse({
    status: 409,
    description:
      'A same-key correction record exists that this request did not advance. ' +
      '`CORRECTION_IN_PROGRESS` means another attempt is still in flight - retry later. ' +
      '`CORRECTION_NEEDS_RECONCILIATION` means an earlier attempt ended without knowing ' +
      'whether the provider created a document - retrying cannot settle it.',
  })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 422, description: 'Provider rejected the correction or adapter does not support corrections' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async issueCorrection(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
    @Body() dto: IssueCorrectionRequestDto,
  ): Promise<InvoiceRecordResponseDto> {
    const original = await this.invoiceService.getInvoiceById(invoiceId);
    if (!original) {
      throw invoiceNotFound(invoiceId);
    }
    if (!original.providerInvoiceId) {
      throw invoiceNotFullyIssued(
        invoiceId,
        'provider-invoice-id',
        `Invoice ${invoiceId} has no provider invoice id — it may not be fully issued yet`,
      );
    }
    if (!original.providerInvoiceNumber || !original.issuedAt) {
      // Pre-#1338 rows issued before providerInvoiceNumber was persisted at
      // construction time need the one-off backfill migration
      // (1818000000004-backfill-ksef-provider-invoice-number.ts) to pass this check.
      throw invoiceNotFullyIssued(
        invoiceId,
        'document-number',
        `Invoice ${invoiceId} is missing document number / issue date — it may not be fully issued yet, ` +
          `or it was issued before the provider stamped its document number and needs a one-off backfill`,
      );
    }

    let issued: InvoiceRecord;
    try {
      // Some adapters (KSeF's FA(3) KOR) cannot correct via a delta — they must
      // resubmit a COMPLETE corrected document, which needs the original
      // document's buyer/currency/lines. Built UNCONDITIONALLY whenever it can be
      // — regardless of whether the resolved connection's adapter actually needs
      // it — rather than resolving the adapter here just to branch on it; adapters
      // that only need deltas (Subiekt) simply ignore the field.
      //
      // #1297: prefer the persisted issuance-time snapshot on the document being
      // corrected (`original.issuedLineSnapshot`) — which, for a correction-of-
      // correction, is the PRIOR correction's own post-correction lines, since
      // `original` is resolved by :invoiceId above. Only when no snapshot exists
      // (rows issued before this column) fall back to rebuilding from the order's
      // CURRENT state — the pre-#1297 behaviour, with its accepted line-fidelity
      // and `buyerTaxId: null` caveats (see `OriginalDocumentSnapshot`'s doc).
      // #1694: per-source numbering axis for the correction, from the original
      // order's origin. Resolved ONLY on the pre-#1297 rebuild path (which
      // already fetches the order record) — the snapshot path deliberately does
      // NOT fetch the order (#1297), so `source` stays absent there and the
      // correction's numbering simply falls back past the source axis (on to
      // currency/register/default, or the base series).
      let source: string | undefined;

      let originalDocument: OriginalDocumentSnapshot | undefined;
      if (original.issuedLineSnapshot) {
        originalDocument = buildOriginalDocumentFromIssuedRecord(original, original.issuedLineSnapshot);
      } else {
        const orderRecord = await this.orders.getOrderRecord(original.orderId);
        originalDocument = orderRecord
          ? await this.buildOriginalDocumentSnapshot({
              orderRecord,
              connectionId: original.connectionId,
              documentType: original.documentType,
              clearanceReference: original.clearanceReference,
              documentNumber: original.providerInvoiceNumber,
              issuedAt: original.issuedAt,
              // #1562: same operator-supplied shipping-line label as the issuance
              // path. Best available approximation for this pre-#1297 rebuild
              // (which already carries line-fidelity caveats); the current
              // connection label matches what issuance would render today.
              // Resolved inside the builder, where the rehydrated order exists.
            })
          : undefined;
        source = orderRecord
          ? await this.resolveSourcePlatformType(orderRecord.sourceConnectionId)
          : undefined;
      }

      issued = await this.invoiceService.issueCorrection({
        connectionId: original.connectionId,
        orderId: original.orderId,
        originalProviderInvoiceId: original.providerInvoiceId,
        documentType: dto.lines.length > 0 ? 'corrected' : undefined,
        // DEF-32: an empty or absent reason is simply not sent.
        reason: dto.reason ? dto.reason : undefined,
        lines: dto.lines.map((l) => ({
          originalLineNumber: l.originalLineNumber,
          newQuantity: l.newQuantity,
          newUnitPriceGross: l.newUnitPriceGross,
        })),
        idempotencyKey: dto.idempotencyKey,
        ...(dto.acknowledgeWarnings?.length ? { acknowledgedWarnings: dto.acknowledgeWarnings } : {}),
        originalDocument,
        source,
        // #1582: optional buyer-identity override (e.g. a wrong NIP on the
        // original). Re-wrapped into the neutral BuyerProfile the adapter uses
        // for the KOR; absent ⇒ the original snapshot's buyer is reused.
        buyerOverride: dto.buyerOverride
          ? new BuyerProfile(
              dto.buyerOverride.name,
              dto.buyerOverride.taxId ? normalizeBuyerTaxId(dto.buyerOverride.taxId) : null,
              {
                line1: dto.buyerOverride.address.line1,
                line2: dto.buyerOverride.address.line2 ?? null,
                city: dto.buyerOverride.address.city,
                postalCode: dto.buyerOverride.address.postalCode,
                countryIso2: dto.buyerOverride.address.countryIso2,
              },
              dto.buyerOverride.type,
              // DEF-08: an identity correction fixes who the buyer is, not where
              // their documents go, so the original's e-mail carries over.
              originalDocument?.buyer.email ?? null,
              dto.buyerOverride.isPublicSectorEntity,
              dto.buyerOverride.isTaxGroupMember,
            )
          : undefined,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }

    // #3365 review: only an ISSUED record is a 201.
    //
    // `issueCorrection` returns the existing record unchanged on two resume
    // arms, and answering 201 Created for either of them states something that
    // did not happen. The sibling issue route already draws this line and says
    // why (#1200: "a re-issue must NOT be reported as a fresh 201 success while
    // an original attempt is in flight"); the correction route simply never
    // applied it.
    //
    // A same-key replay of an ALREADY-ISSUED correction stays 201 with the
    // original record, deliberately unlike the issue route's 409: that route
    // keys on (order, connection), where a second document is a genuine
    // conflict, while this one keys on the caller's idempotency key, where
    // returning the original result IS the contract. A genuinely new correction
    // that fails throws from the service and never reaches here.
    if (issued.status !== 'issued') {
      if (issued.isLeaseLive(new Date())) {
        throw codedHttpError(
          HttpStatus.CONFLICT,
          'CORRECTION_IN_PROGRESS',
          `Correction for invoice ${original.id} is already being issued by an attempt that is ` +
            `still in flight; nothing was issued by this request. Retry once it settles.`,
          { invoiceId: original.id },
        );
      }
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'CORRECTION_NEEDS_RECONCILIATION',
        `A correction record for invoice ${original.id} exists in a state this request cannot ` +
          `advance (status=${issued.status}, failureMode=${issued.failureMode ?? 'unknown'}); ` +
          `nothing was issued. The provider may or may not hold a document for it, so it needs ` +
          `reconciling rather than retrying.`,
        { invoiceId: original.id, status: issued.status },
      );
    }

    // #2100: a correction implies an issued original, so the gate's own
    // invoice-awareness already suppresses a block here. Clearing anyway is the
    // cheap belt-and-braces for a row that predates that suppression.
    await this.clearSalesDocumentBlock(original.orderId);
    return this.toDto(issued);
  }

  @Roles('admin')
  @Post('invoices/:invoiceId/resend-to-ksef')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Re-send a rejected invoice to the tax authority (KSeF)',
    description:
      "Re-triggers transmission of an already-issued document whose clearance ended in " +
      "'rejected', then refreshes the stored regulatory status. Gated to rejected documents " +
      '(409 otherwise) to avoid racing an in-flight submission or re-sending a cleared document. ' +
      'Requires the connection adapter to implement the RegulatoryResubmitter sub-capability ' +
      '(501 when unsupported). Neutral by design (ADR-026) — the core capability carries no ' +
      'regime vocabulary; only this operator-facing route name references KSeF, mirroring /upo.',
  })
  @ApiResponse({ status: 200, description: 'Resubmitted; refreshed record', type: InvoiceRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'Invoice is not in a rejected state' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement RegulatoryResubmitter' })
  @ApiResponse({ status: 502, description: 'Invoicing provider unavailable or the resend failed' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async resendToKsef(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
  ): Promise<InvoiceRecordResponseDto> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }
    // Gate: resend ONLY a terminal-rejected document. Re-sending an in-flight
    // (`submitted`) or already-`accepted` document would race the provider or
    // duplicate a cleared submission, so anything but `rejected` is a 409.
    if (record.regulatoryStatus !== 'rejected') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'INVOICE_NOT_REJECTED',
        `Invoice ${invoiceId} is not in a rejected state (regulatory status ${record.regulatoryStatus}); ` +
          'only rejected invoices can be re-sent',
        { invoiceId, regulatoryStatus: record.regulatoryStatus },
      );
    }

    const adapter = await this.resolveInvoicingAdapter(record.connectionId);
    if (!isRegulatoryResubmitter(adapter)) {
      throw providerCapabilityUnsupported(
        'RegulatoryResubmitter',
        `Adapter for connection ${record.connectionId} does not implement RegulatoryResubmitter`,
        record.connectionId,
      );
    }

    // No OL-side concurrency lease here (unlike the issue path's CAS lease): two
    // concurrent admin clicks both read `rejected` and both re-hit the provider.
    // That is intentional and safe — `resubmitForClearance` only re-sends the SAME
    // document by `providerInvoiceId` and never re-POSTs `invoices.json`, so it
    // cannot double-issue; resend relies on provider-side idempotency rather than
    // an OL lease.
    let result: RegulatoryClearanceResult;
    try {
      result = await adapter.resubmitForClearance(record);
    } catch (error) {
      // Only the provider call is a 502-worthy upstream fault. Keep the local
      // write outside this catch so a TOCTOU persistence failure isn't mislabelled
      // as a provider failure.
      throw this.toProviderBadGateway(error, 'resubmitForClearance');
    }

    // Refresh the stored regulatory status so the projection reflects the new
    // (typically `submitted`) state and the reconciliation sweep resumes polling.
    // The provider already succeeded; a failure here is a local persistence fault
    // (e.g. the record was deleted after the read), mapped on its own terms.
    try {
      const refreshed = await this.invoiceService.applyRegulatoryClearance(invoiceId, result);
      return this.toDto(refreshed);
    } catch (error) {
      if (error instanceof InvoiceRecordNotFoundException) {
        throw invoiceNotFound(invoiceId);
      }
      throw this.toHttpException(error);
    }
  }

  @Roles('admin')
  @Post('invoices/:invoiceId/send-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Email an issued invoice to the buyer (#1353, #3550)',
    description:
      "Works for every provider. A connection with its own email capability (inFakt) sends it " +
      "itself while the address is unchanged; otherwise OpenLinker's mailer sends it with the " +
      'document attached (or linked). `sentVia` says which. The recipient defaults to the ' +
      "buyer's address on the order and can be edited; an edited address is always sent by " +
      "OpenLinker's mailer. A manual send is never refused because the connection's automatic " +
      'buyer emails are off. A refusal carries a readable `message` and a machine `code`. ' +
      'At-least-once: there is no idempotency key, so a retried request (a double submit, a ' +
      'client retry after a timeout) sends the document again. Do not drive this route from ' +
      'an automation that expects at-most-once.',
  })
  @ApiResponse({ status: 200, description: 'Handed to the sender', type: SendInvoiceEmailResponseDto })
  @ApiResponse({ status: 400, description: 'No recipient, or the recipient is not an email address' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'The document is not ready yet (not cleared)' })
  @ApiResponse({ status: 422, description: 'Not fully issued, or no document to attach' })
  @ApiResponse({ status: 502, description: 'The provider or the mailer failed' })
  @ApiResponse({ status: 503, description: 'Email sending is not configured on this server' })
  async sendInvoiceEmail(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
    @Body() dto: SendInvoiceEmailRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SendInvoiceEmailResponseDto> {
    const result = await this.documentEmails.sendInvoiceEmail({
      invoiceId,
      recipient: dto.recipient,
      locale: dto.locale,
      sendCopy: dto.sendCopy,
      actorUserId: user.id,
    });
    if (result.status === 'refused') {
      throw toDocumentEmailException(result);
    }
    return { delivered: true, recipient: result.recipient, sentVia: result.sentVia };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('orders/:orderId/document-emails')
  @ApiOperation({
    summary: "An order's document email attempts (#3550)",
    description:
      'Newest first: each manual attempt to email an invoice or a receipt to the buyer, sent or ' +
      'failed, for the order timeline. Carries no recipient address.',
  })
  @ApiResponse({ status: 200, type: [DocumentEmailDeliveryResponseDto] })
  async listDocumentEmails(
    @Param('orderId') orderId: string,
  ): Promise<DocumentEmailDeliveryResponseDto[]> {
    const rows = await this.documentEmailDeliveries.listForOrder(orderId);
    return rows.map((row) => DocumentEmailDeliveryResponseDto.from(row));
  }

  @Roles('admin')
  @Post('invoices/:invoiceId/mark-paid')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Push an authoritative "paid" state to the provider (#1362)',
    description:
      'Marks an already-issued document as paid with the connection\'s Invoicing provider - ' +
      'the outbound counterpart to the payment-status webhook (#1354). Useful for orders ' +
      'settled before/outside the invoice itself (e.g. a marketplace order the buyer already ' +
      'paid the marketplace for), which a provider has no bank statement to auto-match ' +
      'against. After the provider accepts the mark, OL best-effort re-reads the payment ' +
      'status to refresh its own projection; the returned `paymentStatus` reflects that ' +
      'immediate re-read and may not yet show `paid` if the provider\'s own processing ' +
      'hasn\'t completed - this is not a failure. 501 when the resolved adapter does not ' +
      'implement PaymentMarker.',
  })
  @ApiResponse({ status: 200, description: 'Provider accepted the mark', type: InvoiceRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 422, description: 'Invoice not fully issued (no provider invoice id)' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement PaymentMarker' })
  @ApiResponse({ status: 502, description: 'Invoicing provider unavailable or the mark failed' })
  async markInvoicePaid(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
    @Body() dto: MarkInvoicePaidRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<InvoiceRecordResponseDto> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }
    if (!record.providerInvoiceId) {
      throw invoiceNotFullyIssued(
        invoiceId,
        'provider-invoice-id',
        `Invoice ${invoiceId} has no provider invoice id - it may not be fully issued yet`,
      );
    }

    const adapter = await this.resolveInvoicingAdapter(record.connectionId);
    if (!isPaymentMarker(adapter)) {
      throw providerCapabilityUnsupported(
        'PaymentMarker',
        `Adapter for invoice ${invoiceId} does not implement PaymentMarker`,
        record.connectionId,
      );
    }

    // Proportionate sanity warnings (not hard blocks): the operator may be
    // asserting a financial fact that contradicts OL's own projection, so
    // surface it in the log rather than silently marking. Payment is normally
    // tracked on the original invoice, not on a correction document.
    if (record.documentType === 'corrected') {
      this.logger.warn(
        `Marking a correction document (invoice ${invoiceId}) as paid; payment is normally tracked on the original invoice, not its correction`,
      );
    }
    if (record.paymentStatus === 'paid' || record.paymentStatus === 'partially-paid') {
      this.logger.warn(
        `Invoice ${invoiceId} local payment status is already '${record.paymentStatus}' before marking paid; proceeding at operator request`,
      );
    }

    this.logger.log(
      `Marking invoice ${invoiceId} (connection=${record.connectionId}) as paid, requested by user ${user.id}`,
    );

    const paidDate = dto.paidDate ? new Date(dto.paidDate) : new Date();
    try {
      await adapter.markPaid({ externalInvoiceId: record.providerInvoiceId, paidDate });
    } catch (error) {
      throw this.toProviderBadGateway(error, 'markPaid', invoiceId);
    }

    // Best-effort refresh: the provider mark already succeeded above, so a
    // hiccup here (throw, or a non-throwing 'unchanged' outcome because the
    // provider's own async processing hasn't completed yet) must never fail
    // the request - there is no reconciliation sweep for payment status
    // today, so this immediate re-read is the only automatic attempt to
    // update OL's local projection.
    let projectionChanged = false;
    try {
      const result = await this.paymentStatusRefreshService.refreshByExternalId(
        record.connectionId,
        record.providerInvoiceId,
      );
      projectionChanged = result.outcome === 'updated';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Post-markPaid payment status refresh failed for invoice ${invoiceId}: ${message}`);
    }

    // Only re-read when the refresh actually wrote a new status; on 'unchanged'
    // / 'not-found' / 'unsupported' / a swallowed failure, `record` is already
    // current so a second query would be redundant.
    const refreshed = projectionChanged
      ? await this.invoiceService.getInvoiceById(invoiceId)
      : null;
    return this.toDto(refreshed ?? record);
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('orders/:orderId/invoice')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get the invoice record for an order',
    description:
      'Reads the InvoiceRecord projection for an order. With `connectionId` it is ' +
      'keyed by (orderId, connectionId) — symmetric with how POST /invoices writes ' +
      'the row. WITHOUT it (#2047) it returns the order most recent record on ' +
      'whichever connection holds it, which is how a caller asks "is this order ' +
      'invoiced ANYWHERE?" — the question the order-detail panel needs answered to ' +
      'lock itself to the issuing connection. The invoicing connection is never ' +
      'derived from the order: an OrderRecord carries only its `sourceConnectionId` ' +
      '(the originating marketplace), a distinct capability.',
  })
  @ApiResponse({ status: 200, description: 'Invoice record', type: InvoiceRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Order or invoice not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getInvoiceForOrder(
    @Param('orderId') orderId: string,
    @Query() query: GetInvoiceForOrderQueryDto,
  ): Promise<InvoiceRecordResponseDto> {
    const record = await this.orders.getOrderRecord(orderId);
    if (!record) {
      throw orderNotFound(orderId);
    }
    // The invoice projection is keyed (orderId, connectionId) where connectionId
    // is the INVOICING connection (the one POST stored), NOT the order's
    // sourceConnectionId (the marketplace). A caller that knows the connection
    // keeps the exact pre-#2047 read; a caller that does not (the order-detail
    // panel, which must render the lock BEFORE it knows the connection) omits it
    // and gets the order's record from whichever connection holds it.
    const invoice =
      query.connectionId === undefined
        ? await this.invoiceService.getLatestInvoiceForOrder(orderId)
        : await this.invoiceService.getInvoice({
            orderId,
            connectionId: query.connectionId,
          });
    if (!invoice) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'ORDER_HAS_NO_INVOICE',
        `No invoice for order: ${orderId}`,
        { orderId },
      );
    }
    const dto = this.toDto(invoice);
    // The card needs to know whether the document can be printed or only opened; the same function the bench asks.
    if (invoice.status === 'issued') {
      const { printable, verificationUrl } = await assessInvoicePrintability(
        this.integrationsService,
        invoice,
        this.logger
      );
      dto.printable = printable;
      dto.verificationUrl = verificationUrl;
    }
    // #2047: only the connection-agnostic branch can answer "does this order
    // carry documents on more than one provider?", and only it needs to — a
    // caller that named a connection asked about that connection. The extra read
    // is one indexed lookup over the handful of rows an order holds, and the
    // field is omitted entirely in the (overwhelmingly common) single-connection
    // case, so the response shape only grows where it has something to report.
    if (query.connectionId === undefined) {
      const connectionIds = await this.invoiceService.listInvoiceConnectionIdsForOrder(orderId);
      const others = connectionIds.filter((id) => id !== invoice.connectionId);
      if (others.length > 0) {
        dto.otherInvoicingConnectionIds = others;
      }
    }
    return dto;
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List invoice records',
    description:
      'Paginated list with AC-6 filters: status, connection, regulatory status, ' +
      'issued date range, and buyer-tax-id presence (taxId=with|without, #1202). ' +
      'The taxId filter is served by the neutral denormalized hasBuyerTaxId column ' +
      'on the projection (set on the write path), so no Order join is needed.',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated invoice list',
    type: PaginatedInvoicesResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async listInvoices(@Query() query: ListInvoicesQueryDto): Promise<PaginatedInvoicesResponseDto> {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const filter: InvoiceRecordFilters = {
      status: query.status,
      connectionId: query.connectionId,
      regulatoryStatus: query.regulatoryStatus,
      issuedFrom: query.issuedFrom ? new Date(query.issuedFrom) : undefined,
      issuedTo: query.issuedTo ? new Date(query.issuedTo) : undefined,
      taxId: query.taxId,
    };
    const page = await this.invoiceService.listInvoices(filter, { limit, offset });
    const orderSummaryByOrderId = await this.resolveOrderSummaries(
      page.items.map((record) => record.orderId),
    );
    return {
      items: page.items.map((record) =>
        this.toDto(record, orderSummaryByOrderId.get(record.orderId) ?? null),
      ),
      total: page.total,
      limit,
      offset,
    };
  }

  /**
   * Batch-resolve #1995's `orderSummary` projection for a page of invoices. A
   * SINGLE `IOrderRecordService.findByIds` call scoped to the page's
   * deduplicated order ids — never a per-order fan-out (mirrors the shipping
   * context's `ShipmentController.resolveOrderContext`). Degrades to an empty
   * map (every row's summary `null`) on a batch-read failure — a broken
   * enrichment must never take down the primary invoices read.
   */
  private async resolveOrderSummaries(orderIds: string[]): Promise<Map<string, OrderSummary | null>> {
    const distinct = [...new Set(orderIds)];
    if (distinct.length === 0) {
      return new Map();
    }
    let records: Awaited<ReturnType<IOrderRecordService['findByIds']>> = [];
    try {
      records = await this.orders.findByIds(distinct);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to batch-resolve orders for invoices list: ${message}`);
    }
    const recordByOrderId = new Map(records.map((record) => [record.internalOrderId, record]));
    return new Map(
      distinct.map((orderId) => [orderId, buildOrderSummary(recordByOrderId.get(orderId))]),
    );
  }

  /**
   * Rehydrate the typed Order from the persisted snapshot, surfacing the
   * PII-clean `OrderSnapshotUnavailableError` (not `ready`, or buyer redacted)
   * as a 422 with a generic message. The caller wraps mapper/service errors;
   * this keeps the rehydration failure mapped consistently.
   */
  private rehydrateOrder(orderId: string, record: OrderRecord): Order {
    try {
      return orderFromReadySnapshot(record);
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) {
        // PII-clean, generic 422 — never echo snapshot contents.
        throw codedHttpError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'ORDER_BUYER_DETAILS_UNAVAILABLE',
          `Order ${orderId} buyer details are unavailable for invoicing`,
          { orderId },
        );
      }
      throw error;
    }
  }

  /** Map the optional B2B tax-id DTO onto the neutral, scheme-tagged identifier. */
  private toTaxIdentifier(
    dto: IssueInvoiceRequestDto['buyerTaxId'],
  ): TaxIdentifier | null {
    return dto ? normalizeBuyerTaxId(dto) : null;
  }

  /**
   * ISO 8601 calendar date only (`YYYY-MM-DD`). Anchored to UTC (matches the
   * adapter-side `toIsoDate` precedent in `KsefInvoicingAdapter`) — a `Date`
   * close to local midnight in a UTC+ timezone can report the previous day's
   * calendar date. Acceptable here since the value only threads through as an
   * opaque correction-linkage field, never rendered to an operator directly.
   */
  private toIsoDateOnly(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /**
    snapshot: IssuedLineSnapshot,
      ...(snapshot.additionalParties?.length ? { additionalParties: snapshot.additionalParties } : {}),
   * FALLBACK (pre-#1297) reconstruction: rebuild the original document's
   * buyer/currency/lines from the order's CURRENT snapshot for records issued
   * before `issuedLineSnapshot` existed — mirrors `retryOne`'s keyless-re-issue
   * reconstruction. The buyer tax id is not recoverable this way, so it is
   * rebuilt as `buyerTaxId: null`, and lines reflect the order's current state
   * (see `OriginalDocumentSnapshot`'s doc comment for the line-fidelity caveat).
   * Takes a single options object (rather than positional params) so call
   * sites can't accidentally transpose two same-typed fields (e.g.
   * `documentNumber` / `clearanceReference`, both nullable strings).
   */
  private async buildOriginalDocumentSnapshot(input: {
    orderRecord: OrderRecord;
    connectionId: string;
    documentType: string;
    clearanceReference: string | null;
    documentNumber: string;
    issuedAt: Date;
  }): Promise<OriginalDocumentSnapshot> {
    const {
      orderRecord,
      connectionId,
      documentType,
      clearanceReference,
      documentNumber,
      issuedAt,
    } = input;
    const order = this.rehydrateOrder(orderRecord.internalOrderId, orderRecord);
    const issueCmd = toIssueInvoiceCommand({
      order,
      connectionId,
      buyerTaxId: null,
      documentType: documentType.length > 0 ? documentType : undefined,
      deliveryLine: await this.resolveDeliveryLineFor(
        order,
        orderRecord.sourceConnectionId,
        connectionId,
      ),
      ...(await this.resolveGiftSettings(orderRecord.sourceConnectionId)),
      bundleDocument: await this.orderBundleDocuments.resolveForDocuments(
        orderRecord,
        orderRecord.sourceConnectionId,
      ),
      acceptsZeroValueLine: await this.resolveAcceptsZeroValueLine(connectionId),
    });
    return {
      buyer: issueCmd.buyer,
      currency: issueCmd.currency,
      documentType: issueCmd.documentType ?? 'invoice',
      lines: issueCmd.lines,
      clearanceReference,
      documentNumber,
      issueDate: this.toIsoDateOnly(issuedAt),
    };
  }

  /**
   * Map issuance errors to operator-readable HTTP codes WITHOUT leaking
   * provider/PII diagnostics:
   *   - mapper pre-issue errors (bad buyer / net pricing) → 400 (client-fixable);
   *   - `OrderSnapshotUnavailableError` → 422 (generic buyer-unavailable);
   *   - `AdapterNotFoundException` → 502 (provider unavailable);
   *   - any other adapter rejection → 422 with a GENERIC message + correlation
   *     id (the provider/error text is logged internally, NEVER returned);
   *   - capability/connection-resolution errors propagate UNCAUGHT (handled by
   *     the global filter — they are not invoice-issuance rejections).
   */
  /**
   * Thread what the operator stated about this sale onto the command (DEF-20 /
   * DEF-30): annotation flags, parties besides seller and buyer, and per-line
   * markers matched to the order's lines by `orderLineId`. A marker naming a
   * line the order does not have is a request error, not a silent drop.
   */
  private withOperatorClassification(
    command: IssueInvoiceCommand,
    dto: IssueInvoiceRequestDto,
  ): IssueInvoiceCommand {
    let next = command;
    if (dto.annotations) {
      next = { ...next, annotations: { ...next.annotations, ...dto.annotations } };
    }
    if (dto.additionalParties?.length) {
      next = {
        ...next,
        additionalParties: dto.additionalParties.map((party) => ({
          role: party.role,
          name: party.name,
          taxId: party.taxId ? normalizeBuyerTaxId(party.taxId) : null,
          ...(party.address
            ? { address: { ...party.address, line2: party.address.line2 ?? null } }
            : {}),
        })),
      };
    }
    if (dto.lineClassifications?.length) {
      const byLine = new Map(dto.lineClassifications.map((c) => [c.orderLineId, c]));
      const known = new Set(next.lines.map((line) => line.orderLineId).filter(Boolean));
      const unknown = [...byLine.keys()].filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw invoiceDataInvalid(
          'unknown-order-lines',
          `lineClassifications name order lines this invoice does not carry: ${unknown.join(', ')}`,
          { lines: unknown.join(', ') },
        );
      }
      next = {
        ...next,
        lines: next.lines.map((line) => {
          const marker = line.orderLineId ? byLine.get(line.orderLineId) : undefined;
          return marker
            ? {
                ...line,
                ...(marker.gtuCode ? { gtuCode: marker.gtuCode } : {}),
                ...(marker.procedureCode ? { procedureCode: marker.procedureCode } : {}),
              }
            : line;
        }),
      };
    }
    return next;
  }

  /** The shared live-order gate (DEF-26) for one order record. */
  private async decideLiveIssuance(record: OrderRecord): Promise<LiveOrderIssuanceDecision> {
    const summary = (await this.refunds.getRefundSummariesForOrders([record.internalOrderId])).get(
      record.internalOrderId,
    );
    return decideLiveOrderIssuance(toLiveOrderIssuanceFacts(record, summary));
  }

  private toHttpException(error: unknown): Error {
    if (error instanceof DuplicateInvoiceRecordException) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'INVOICE_RECORD_DUPLICATE',
        'An invoice record with this idempotency key already exists',
      );
    }
    // #2047: the order is already invoiced on ANOTHER connection (or an in-doubt
    // attempt there may have created a document). One sale is one invoice, so this
    // is a 409, not a provider rejection. The body names the issuing connection +
    // invoice so the FE can point the operator at the real document; the message is
    // PII-clean (ids and a neutral status only).
    if (error instanceof OrderAlreadyInvoicedException) {
      return codedHttpError(HttpStatus.CONFLICT, 'ORDER_ALREADY_INVOICED', error.message, undefined, {
        error: 'OrderAlreadyInvoicedException',
        issuingConnectionId: error.issuingConnectionId,
        blockingInvoiceId: error.blockingInvoiceId,
        blockingStatus: error.blockingStatus,
      });
    }
    // #2157, ADR-041 §3a/3b: the order already has a fiscal RECEIPT — a
    // different sales-document KIND — on a fiscalization connection. Also a
    // 409: one sale gets one originating document, invoice or receipt, never
    // both.
    if (error instanceof OrderAlreadyHasFiscalReceiptException) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'ORDER_ALREADY_HAS_FISCAL_RECEIPT',
        error.message,
        undefined,
        {
          error: 'OrderAlreadyHasFiscalReceiptException',
          registeringConnectionId: error.registeringConnectionId,
          blockingRecordId: error.blockingRecordId,
          blockingStatus: error.blockingStatus,
        },
      );
    }
    // #2047: a concurrent issuance holds the per-order lock and has persisted
    // nothing yet, so there is no document to point at — only a timing accident.
    // Also a 409, but RETRYABLE and carrying no connection/invoice ids (there are
    // none to carry): `retryable: true` is what lets the FE offer "try again"
    // rather than the already-invoiced branch's "open the existing document".
    if (error instanceof InvoiceIssueContendedException) {
      return codedHttpError(HttpStatus.CONFLICT, 'INVOICE_ISSUE_CONTENDED', error.message, undefined, {
        error: 'InvoiceIssueContendedException',
        retryable: true,
      });
    }
    // #2248 (ADR-063 § 6): the order carries a line with no tax rate, so no
    // document can state what tax was charged. 422 rather than 400 - the request
    // is well formed, the DATA it names is not yet issuable - and rather than 409,
    // which would say a document already exists. `retryable: false` distinguishes
    // it from the contended 409 above: retrying changes nothing until the rate is
    // added in the shop, which is what the body's ids point the operator at.
    if (error instanceof MissingTaxRateException) {
      return codedHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'MISSING_TAX_RATE',
        error.message,
        { lineCount: error.finding.lineCount, totalLines: error.finding.totalLines },
        {
          error: 'MissingTaxRateException',
          reason: 'missing-tax-rate',
          retryable: false,
          lineCount: error.finding.lineCount,
          totalLines: error.finding.totalLines,
          firstLineRef: error.finding.firstLineRef,
        },
      );
    }
    // ADR-083: a set that cannot be presented without guessing a rate or a
    // price. 422 like the missing-rate refusal: the request is well formed, the
    // catalogue DATA is not yet usable.
    if (error instanceof BundleSplitUnknownError) {
      return new UnprocessableEntityException({
        message: error.message,
        error: 'BundleSplitUnknownError',
        reason: 'bundle-split-unknown',
        retryable: false,
        lineId: error.lineId,
      });
    }
    // Messages built by OpenLinker's own mappers, not by a provider.
    if (error instanceof InvalidBuyerProfileError) {
      return invoiceDataInvalid('buyer-profile', error.message);
    }
    if (error instanceof InvalidInvoiceLineError) {
      return invoiceDataInvalid('invoice-line', error.message);
    }
    if (error instanceof UnsupportedPriceTreatmentError) {
      return invoiceDataInvalid('price-treatment', error.message);
    }
    if (error instanceof OrderSnapshotUnavailableError) {
      return codedHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ORDER_BUYER_DETAILS_UNAVAILABLE',
        'Order buyer details are unavailable for invoicing',
      );
    }
    // A connection with no numbering series configured is an actionable
    // CONFIGURATION fault, not a provider rejection. Surface it as a 400 that
    // carries the exception name so the FE can render a "configure numbering"
    // CTA (AC #6) instead of a generic toast. The message is PII-clean (it names
    // only the connection id) and mirrors the capability-filter body shape.
    if (error instanceof MissingNumberingSeriesException) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'MISSING_NUMBERING_SERIES',
        error.message,
        undefined,
        { error: 'MissingNumberingSeriesException' },
      );
    }
    // Capability resolution / enablement errors are a connection-CONFIGURATION
    // fault, NOT an issuance rejection. Propagate them UNCAUGHT so the global
    // exception filter classifies them — do NOT mis-map to a generic 422.
    if (
      error instanceof CapabilityNotSupportedException ||
      error instanceof CapabilityNotEnabledException
    ) {
      return error;
    }
    if (error instanceof AdapterNotFoundException) {
      return invoicingProviderUnavailable();
    }
    // A TERMINAL rejection the adapter classified (#3772). The service has
    // already stored this exact classification on the record - `classifyInvoiceFailure`
    // is the one function both read - so the response and the record can never
    // disagree. The body carries only the closed code and PII-free sentences:
    // `failureReason` is a fixed constant per code unless the adapter vouched
    // for its own sentence by opting in (a declared cause, or
    // `reasonIsOperatorSafe`). The raw message is still logged, never
    // returned, since it may echo provider or buyer data.
    if (classifyInvoiceFailureMode(error) === 'rejected') {
      const { failureCode, failureReason } = classifyInvoiceFailure(error);
      const correlationId = `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      this.logger.warn(
        `Invoice issuance rejected (${correlationId}, failureCode=${failureCode}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return codedHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVOICE_ISSUE_REJECTED',
        failureReason,
        { failureCode },
        {
          error: 'InvoiceIssueRejected',
          failureCode,
          ...(failureCode === 'connection-setup-incomplete' ||
          failureCode === 'connection-setting-rejected' ||
          failureCode === 'acknowledgement-required'
            ? { failureReason }
            : {}),
          // The code the operator sends back in `acknowledgeWarnings` to proceed.
          ...(failureCode === 'acknowledgement-required'
            ? { warningCode: readAcknowledgementWarningCode(error) }
            : {}),
        },
      );
    }
    // In doubt (#4624): the provider may have created the document after we
    // stopped waiting. Saying "rejected" here sent operators to retry into a
    // duplicate; the same request again is safe, it asks the provider first.
    // Only an adapter that DECLARED in-doubt; an unclassified throw keeps the
    // generic answer below.
    if ((error as { failureMode?: unknown } | null)?.failureMode === 'in-doubt') {
      return codedHttpError(
        HttpStatus.GATEWAY_TIMEOUT,
        'INVOICE_ISSUE_IN_DOUBT',
        'The provider has not confirmed the document yet; it may already exist. Repeat the same request to check with the provider - it will not be created twice.',
      );
    }
    // Any other throw from the issuance path is an adapter failure the service
    // could not classify. Do NOT return it verbatim - it may carry
    // provider-echoed buyer PII. Log internally with a correlation id; return a
    // generic 422 referencing only that id.
    if (error instanceof Error) {
      const correlationId = `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      this.logger.warn(`Invoice issuance rejected (${correlationId}): ${error.message}`);
      return codedHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVOICE_ISSUE_FAILED',
        `Invoice issuance was rejected by the provider (correlationId: ${correlationId})`,
        { correlationId },
      );
    }
    return codedHttpError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'INVOICE_ISSUE_FAILED',
      'Invoice issuance was rejected by the provider',
    );
  }

  /**
   * Explicit field projection (mirrors customers `toDto`): never spreads the
   * entity, and DELIBERATELY omits `idempotencyKey` + `errorMessage`.
   *
   * @param orderSummary Batched order-identity projection (#1995). Defaults to
   *   `null` — every call site except `listInvoices` is a single-record
   *   read/write with no batched order context to hand it.
   */
  private toDto(record: InvoiceRecord, orderSummary: OrderSummary | null = null): InvoiceRecordResponseDto {
    return {
      id: record.id,
      connectionId: record.connectionId,
      orderId: record.orderId,
      providerType: record.providerType,
      documentType: record.documentType,
      status: record.status,
      providerInvoiceId: record.providerInvoiceId,
      providerInvoiceNumber: record.providerInvoiceNumber,
      warehouseReleaseOutcome: record.warehouseReleaseOutcome,
      warehouseReleaseNumber: record.warehouseReleaseNumber,
      regulatoryStatus: record.regulatoryStatus,
      clearanceReference: record.clearanceReference,
      clearanceDetail: record.clearanceDetail,
      // W1 failure semantics (errorMessage stays omitted — PII).
      failureMode: record.failureMode,
      failureCode: record.failureCode,
      failureReason: record.failureReason,
      pdfUrl: record.pdfUrl,
      issuedAt: record.issuedAt ? record.issuedAt.toISOString() : null,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      orderSummary: orderSummary ? OrderSummaryProjectionDto.fromSummary(orderSummary) : null,
      // #3188 - the three-state value the `taxId=with|without` filter was asking
      // about. Decoded here for the same reason `fromDomain` decodes it: `''` is
      // the asserted-none state, not an empty id.
      buyerTaxId: decodeBuyerTaxIdColumn(record.buyerTaxId),
    };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId/attachment')
  @ApiOperation({
    summary: 'What can be attached for this issued document (#3548)',
    description:
      'One answer for every provider: real PDF bytes (`pdf`, streamed by `downloadPath`), a public ' +
      'link (`link`), `waiting` while the document is not cleared yet or the provider did not ' +
      'answer, or `none` when it is cleared and still has nothing attachable. Never a 5xx for a ' +
      'missing document: `waiting` and `none` are answers, not failures. Never downloads the ' +
      'document: a `pdf` is reported from what the provider declares it can render, so the ' +
      '`downloadPath` route may still answer 409 if the provider is not ready when it is called.',
  })
  @ApiResponse({ status: 200, type: InvoiceAttachmentResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  async getAttachment(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
  ): Promise<InvoiceAttachmentResponseDto> {
    const attachment = await this.attachments.describeAttachment(invoiceId);
    if (attachment === null) {
      throw invoiceNotFound(invoiceId);
    }
    return InvoiceAttachmentResponseDto.fromDomain(invoiceId, attachment);
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId/marketplace-upload')
  @ApiOperation({
    summary: 'Whether the document reached the marketplace order (#3549)',
    description:
      'One entry per marketplace connection the document was offered to; an empty list means no ' +
      'upload was attempted yet. A channel that cannot hold the document may get it by email to ' +
      'the buyer instead (#4768): the email states (`emailing`, `emailed`, `email-failed`, ' +
      '`email-not-sent`) are reported on the same entry. Codes only - no provider message is ' +
      'ever returned.',
  })
  @ApiResponse({ status: 200, type: InvoiceMarketplaceUploadResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  async getMarketplaceUpload(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
  ): Promise<InvoiceMarketplaceUploadResponseDto> {
    const invoice = await this.invoiceService.getInvoiceById(invoiceId);
    if (invoice === null) throw invoiceNotFound(invoiceId);
    return InvoiceMarketplaceUploadResponseDto.fromDomain(
      invoiceId,
      await this.marketplaceUploads.getStatus(invoiceId),
    );
  }

  @Roles('admin')
  @Post('invoices/:invoiceId/marketplace-upload/retry')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Queue another attempt to attach the document to the marketplace order (#3549)',
    description:
      'Queues a new upload job. Rows that already uploaded, that the marketplace cannot take, ' +
      'or whose document was emailed or tried by email are left alone by the job itself, so ' +
      'retrying never sends a document twice.',
  })
  @ApiResponse({ status: 202, description: 'Upload queued' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 503, description: 'Could not queue the job' })
  async retryMarketplaceUpload(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
  ): Promise<{ queued: true }> {
    const result = await this.marketplaceUploads.enqueueUpload(invoiceId, { retry: true });
    if (result === 'skipped') throw invoiceNotFound(invoiceId);
    if (result === 'failed') {
      throw codedHttpError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'MARKETPLACE_UPLOAD_NOT_QUEUED',
        'Could not queue the marketplace upload',
        { invoiceId },
      );
    }
    return { queued: true };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId/verification-link')
  @ApiOperation({
    summary: "The tax authority's public verification link for an invoice",
    description:
      'The link a QR verification code on a copy handed outside the authority system encodes ' +
      "(KSeF: KOD I). Built by the provider adapter from the document it submitted, so its host, " +
      'date and hash are the ones the authority checks (DEF-02 / DEF-03). `url` is null when the ' +
      'provider offers no such link or the document is not cleared yet.',
  })
  @ApiResponse({ status: 200, description: '{ url: string | null }' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  async getVerificationLink(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
  ): Promise<{ url: string | null }> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }
    try {
      const adapter = await this.integrationsService.getCapabilityAdapter<InvoicingPort>(
        record.connectionId,
        'Invoicing',
      );
      if (!isRegulatoryVerificationLinkReader(adapter)) {
        return { url: null };
      }
      const link = await adapter.getVerificationLink(record);
      return { url: link?.url ?? null };
    } catch (error) {
      // A connection that cannot be resolved has no link to offer; the panel
      // then shows none rather than a guessed one.
      this.logger.warn(
        `No verification link for invoice ${invoiceId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { url: null };
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId/content')
  @ApiOperation({
    summary: 'Get the issued-document content snapshot for an invoice',
    description:
      'Returns the neutral issued-document content (seller/buyer/lines/VAT/totals, §7.3) captured ' +
      'at issue time. 404 when the invoice id is unknown; 409 when the invoice carries no content ' +
      'snapshot yet (e.g. still pending, or issued by an adapter that did not capture content).',
  })
  @ApiResponse({ status: 200, description: 'Issued-document content', type: IssuedDocumentContentDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'No content snapshot available for this invoice' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getContent(@Param('invoiceId', invoiceIdPipe()) invoiceId: string): Promise<IssuedDocumentContentDto> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }
    if (!record.documentContent) {
      throw invoiceDocumentUnavailable(
        invoiceId,
        'no-snapshot',
        `No content snapshot is available for invoice ${invoiceId} (status ${record.status})`,
        { status: record.status },
      );
    }
    // #2076: `documentContent` and `issuedLineSnapshot` are separate columns
    // from separate migrations, so a row issued between those deploys has
    // content but no snapshot — and `issueCorrection` above then rebuilds the
    // original document from the order's CURRENT state instead of indexing
    // these lines. Report which it is, so a correction UI never lets an
    // operator pick a position from an array the server will not index.
    return IssuedDocumentContentDto.fromDomain(
      record.documentContent,
      record.issuedLineSnapshot != null,
    );
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId/document')
  @ApiOperation({
    summary: 'Download a regulatory document for an invoice by neutral kind',
    description:
      'Returns the neutral document bytes for an issued invoice by `kind`: `source` (the persisted ' +
      'machine-readable source document — PL/KSeF: the FA(3) XML — served from the snapshot), ' +
      '`rendered` (a human-readable rendering, when the provider produces one server-side), or ' +
      '`confirmation` (the authority confirmation document — PL/KSeF: the UPO — equivalent to the ' +
      'dedicated `/upo` route). `kind` defaults to `source`. 400 on an unknown kind; 404 when the ' +
      'invoice id is unknown; 409 when the requested document is not available (not issued, no ' +
      'snapshot, or the provider cannot produce it).',
  })
  @ApiQuery({ name: 'kind', enum: ['source', 'rendered', 'confirmation'], required: false })
  @ApiProduces('application/xml', 'application/pdf', 'text/html')
  @ApiResponse({ status: 200, description: 'Document bytes (Content-Type per provider)' })
  @ApiResponse({ status: 400, description: 'Unknown document kind' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'Document not available for this invoice' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async downloadDocument(
    @Param('invoiceId', invoiceIdPipe()) invoiceId: string,
    @Res() res: Response,
    @Query('kind') kindParam?: string,
  ): Promise<void> {
    const kind = this.parseDocumentKind(kindParam);
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }

    if (kind === 'source') {
      // The source document is core-persisted (snapshotted at issue) — served
      // straight from the record, no provider round-trip.
      if (!record.sourceDocument) {
        throw invoiceDocumentUnavailable(
          invoiceId,
          'no-source',
          `No source document is available for invoice ${invoiceId} (status ${record.status})`,
          { kind, status: record.status },
        );
      }
      this.streamStoredDocument(res, invoiceId, kind, record.sourceDocument);
      return;
    }

    // `rendered` (and any future provider-served kind) goes through the adapter.
    if (record.status !== 'issued' || record.regulatoryStatus !== 'accepted') {
      throw invoiceDocumentUnavailable(
        invoiceId,
        'not-ready',
        `Document is not yet available for invoice ${invoiceId} (status ${record.status}, regulatory ${record.regulatoryStatus})`,
        { kind, status: record.status, regulatoryStatus: record.regulatoryStatus },
      );
    }
    const adapter = await this.integrationsService.getCapabilityAdapter<InvoicingPort>(
      record.connectionId,
      'Invoicing',
    );
    if (!isRegulatoryDocumentReader(adapter)) {
      throw invoiceDocumentUnavailable(
        invoiceId,
        'no-downloads',
        `Invoice ${invoiceId} provider does not expose downloadable documents`,
        { kind },
      );
    }
    try {
      const document = await adapter.getRegulatoryDocument(record, kind);
      this.streamBinaryDocument(res, invoiceId, kind, document.contentType, Buffer.from(document.content));
    } catch (error) {
      if (error instanceof UnsupportedRegulatoryDocumentKindError) {
        throw invoiceDocumentUnavailable(
          invoiceId,
          'kind-unsupported',
          `Invoice ${invoiceId} provider cannot produce a '${kind}' document`,
          { kind },
        );
      }
      if (error instanceof RegulatoryDocumentNotReadyError) {
        throw invoiceDocumentUnavailable(
          invoiceId,
          'not-cleared',
          `Invoice ${invoiceId} '${kind}' document is not available until the invoice is cleared`,
          { kind },
        );
      }
      throw error;
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId/upo')
  @ApiOperation({
    summary: 'Download the authority confirmation document (UPO) for a cleared invoice',
    description:
      'Returns the neutral confirmation document bytes (XML/PDF, provider-dependent) for an ' +
      'issued + cleared invoice record. 404 when the invoice id is unknown; 409 when the document ' +
      'is not yet available (record not cleared, or its provider cannot return a confirmation).',
  })
  @ApiProduces('application/xml', 'application/pdf')
  @ApiResponse({ status: 200, description: 'UPO document bytes (Content-Type per provider)' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'UPO not yet available for this invoice' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async downloadUpo(@Param('invoiceId', invoiceIdPipe()) invoiceId: string, @Res() res: Response): Promise<void> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }
    if (record.status !== 'issued' || record.regulatoryStatus !== 'accepted') {
      throw invoiceDocumentUnavailable(
        invoiceId,
        'not-ready',
        `UPO is not yet available for invoice ${invoiceId} (status ${record.status}, regulatory ${record.regulatoryStatus})`,
        { kind: 'confirmation', status: record.status, regulatoryStatus: record.regulatoryStatus },
      );
    }

    const adapter = await this.integrationsService.getCapabilityAdapter<InvoicingPort>(
      record.connectionId,
      'Invoicing',
    );
    if (!isRegulatoryDocumentReader(adapter)) {
      throw invoiceDocumentUnavailable(
        invoiceId,
        'no-confirmation',
        `Invoice ${invoiceId} provider does not expose a confirmation document`,
        { kind: 'confirmation' },
      );
    }

    // `@Res()` disables Nest's serializer (binary, not JSON). The adapter call
    // runs FIRST so a thrown error still routes through the exception layer
    // before any byte is written; `res.*` only ever runs on success.
    try {
      const document = await adapter.getRegulatoryDocument(record, 'confirmation');
      this.streamBinaryDocument(res, invoiceId, 'confirmation', document.contentType, Buffer.from(document.content));
    } catch (error) {
      if (error instanceof UnsupportedRegulatoryDocumentKindError) {
        throw invoiceDocumentUnavailable(
          invoiceId,
          'no-confirmation',
          `Invoice ${invoiceId} provider cannot produce a confirmation document`,
          { kind: 'confirmation' },
        );
      }
      if (error instanceof RegulatoryDocumentNotReadyError) {
        throw invoiceDocumentUnavailable(
          invoiceId,
          'not-ready',
          `UPO is not yet available for invoice ${invoiceId}`,
          { kind: 'confirmation' },
        );
      }
      throw error;
    }
  }

  // Declared last: must not shadow the more specific
  // `invoices/:invoiceId/upo` + `invoices/:invoiceId/content` sub-resources above.
  @Roles('admin', 'operator', 'viewer')
  @Get('invoices/:invoiceId')
  @ApiOperation({
    summary: 'Get an invoice record by id',
    description:
      'Returns the neutral full invoice record (status, provider ids, clearance, timestamps). ' +
      '404 when the invoice id is unknown. The rich issued-document content lives behind ' +
      '`GET /invoices/:invoiceId/content`.',
  })
  @ApiResponse({ status: 200, description: 'Invoice record', type: InvoiceRecordResponseDto })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getInvoice(@Param('invoiceId', invoiceIdPipe()) invoiceId: string): Promise<InvoiceRecordResponseDto> {
    const record = await this.invoiceService.getInvoiceById(invoiceId);
    if (!record) {
      throw invoiceNotFound(invoiceId);
    }
    return InvoiceRecordResponseDto.fromDomain(record, null);
  }

  /**
   * Narrow the `?kind=` query to a `RegulatoryDocumentKind`, defaulting to
   * `source`. `confirmation` is also reachable here (in addition to its
   * dedicated `/upo` alias) — any of the three neutral kinds is valid.
   */
  private parseDocumentKind(raw: string | undefined): RegulatoryDocumentKind {
    const value = raw ?? 'source';
    if ((RegulatoryDocumentKindValues as readonly string[]).includes(value)) {
      return value as RegulatoryDocumentKind;
    }
    throw codedHttpError(
      HttpStatus.BAD_REQUEST,
      'DOCUMENT_KIND_UNKNOWN',
      `Unknown document kind '${value}'. Supported: ${RegulatoryDocumentKindValues.join(', ')}`,
      { kind: value, supported: RegulatoryDocumentKindValues.join(', ') },
    );
  }

  /** Stream a core-persisted {@link StoredDocument} (base64-decoded) as an attachment. */
  private streamStoredDocument(
    res: Response,
    invoiceId: string,
    kind: RegulatoryDocumentKind,
    document: StoredDocument,
  ): void {
    this.streamBinaryDocument(
      res,
      invoiceId,
      kind,
      document.contentType,
      Buffer.from(document.contentBase64, 'base64'),
    );
  }

  /**
   * Set the binary download headers and send. `@Res()` disables Nest's JSON
   * serializer; callers must run any throwing work BEFORE this so errors still
   * route through the exception layer before a byte is written.
   */
  private streamBinaryDocument(
    res: Response,
    invoiceId: string,
    kind: RegulatoryDocumentKind,
    contentType: string,
    body: Buffer,
  ): void {
    if (body.length > 20 * 1024 * 1024) {
      throw invoiceDocumentUnavailable(
        invoiceId,
        'too-large',
        `Document for invoice ${invoiceId} exceeds the 20 MB size limit (${body.length} bytes)`,
        { kind, limitBytes: 20 * 1024 * 1024 },
      );
    }
    const safeContentType = contentType.length > 0 ? contentType : 'application/octet-stream';
    const ext = extensionForContentType(safeContentType);
    res.setHeader('Content-Type', safeContentType);
    res.setHeader('Content-Disposition', `attachment; filename="ol-${kind}-${invoiceId}.${ext}"`);
    res.send(body);
  }
}
