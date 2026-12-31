/**
 * Fiscalization Controller (#1908)
 *
 * HTTP surface for fiscal registration. Composes the `RegisterTransactionCommand`
 * SERVER-SIDE from the core order - the client never sends the sale lines - and
 * maps domain errors to operator-readable HTTP codes without leaking the
 * internal diagnostic.
 *
 * v1 registers on an EXPLICIT OPERATOR REQUEST and nothing else. OpenLinker never
 * decides whether an order legally requires a fiscal registration (ADR-042
 * decision 9); the seller and their accountant own that determination, and
 * automatic document routing is the sibling ADR-041 decision, deliberately
 * sequenced after this work.
 *
 * THIN controller: reaches orders through `IOrderRecordService` and fiscalization
 * through `IFiscalRegistrationService` - never a repository port.
 *
 * Guards are GLOBAL (`JwtAuthGuard` then `RolesGuard`), so no redundant
 * `@UseGuards` is declared. The two writes carry `@Roles('admin')`.
 *
 * **The reads are `@Roles('admin', 'operator', 'viewer')`, not `@AnyRole()`
 * (#2413).** A fiscal registration is the same class of object as the invoicing
 * reads #2413 narrowed, under a different controller — excluding one and not
 * the other would key the decision on file layout rather than on what the data
 * is. Behaviourally identical for every role that exists today; it excludes the
 * new `packer` role by construction. See
 * `docs/plans/implementation-plan-bench-packer-role-idle-lock-handover.md` § 2.3.
 *
 * @module apps/api/src/fiscalization/http
 */
import {
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  ISalesSpaceScopeService,
} from '@openlinker/core/sales-spaces';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  type HttpException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  FISCAL_REGISTRATION_SERVICE_TOKEN,
  FiscalReconcileCheckFailedException,
  FiscalRegistrationContendedException,
  FiscalRegistrationNotInDoubtException,
  FiscalRegistrationRecordNotFoundException,
  IFiscalRegistrationService,
  InvalidFiscalLineError,
  MissingIdempotencyKeyException,
  fiscalRegistrationIdempotencyKey,
  OrderAlreadyHasInvoiceException,
  OrderAlreadyRegisteredException,
  FiscalRegistrationNotRestartableException,
  UnsupportedFiscalPriceTreatmentError,
  toRegisterTransactionCommand,
} from '@openlinker/core/fiscalization';
import { normalizeShippingLineName } from '@openlinker/core/invoicing';
import { CONNECTION_PORT_TOKEN, ConnectionPort } from '@openlinker/core/identifier-mapping';
import {
  readDeliveryOnDocuments,
  readGiftDocumentSettings,
  SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
  type ISalesDocumentSettingsService,
  BundleSplitUnknownError,
  readZeroValueLineSupport,
  resolveDeliveryLine,
  type GiftDocumentSettings,
} from '@openlinker/core/sales-documents';
import type {
  DeliveryOnDocumentsConfig,
  ResolvedDeliveryLine,
} from '@openlinker/core/sales-documents';
import type {
  FiscalRegistrationRecord,
  FiscalRegistrationRequestAccepted,
  RegisterTransactionCommand,
} from '@openlinker/core/fiscalization';
import {
  IOrderBundleDocumentService,
  IOrderDocumentEmailService,
  IOrderRecordService,
  ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
  ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  OrderSnapshotUnavailableError,
  orderFromReadySnapshot,
} from '@openlinker/core/orders';
import type { Order, OrderRecord } from '@openlinker/core/orders';
import { INTEGRATIONS_SERVICE_TOKEN, IIntegrationsService } from '@openlinker/core/integrations';
import type { FiscalizationPort } from '@openlinker/core/fiscalization';
import { Logger } from '@openlinker/shared/logging';

import { AcceptedFiscalRegistrationResponseDto } from './dto/accepted-fiscal-registration-response.dto';
import { FiscalRegistrationProgressResponseDto } from './dto/fiscal-registration-progress-response.dto';
import { FiscalRegistrationResponseDto } from './dto/fiscal-registration-response.dto';
import { ReconcileFiscalRegistrationResponseDto } from './dto/reconcile-fiscal-registration-response.dto';
import { RegisterFiscalTransactionRequestDto } from './dto/register-fiscal-transaction-request.dto';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../auth/auth.types';
import { toDocumentEmailException } from '../../common/http/document-email-refusal';
import { SendInvoiceEmailResponseDto } from '../../invoicing/http/dto/send-invoice-email-response.dto';
import { SendReceiptEmailRequestDto } from './dto/send-receipt-email-request.dto';

/**
 * The exactly-once key for this surface.
 *
 * One connection registering one order is one sale, so a repeated request - a
 * double click, a retried fetch, a duplicated job - is idempotent BY
 * CONSTRUCTION rather than by the caller remembering to send a key.
 *
 * It is the ONLY key this endpoint can produce: the request DTO deliberately
 * carries no `idempotencyKey`, because a caller-chosen key would bypass the read
 * gate and register the same sale a second time. See the DTO for the full
 * reasoning.
 *
 * The format itself lives in `@openlinker/core/fiscalization` (#2525) so this
 * surface and the auto-issue gate cannot drift apart; two copies of a key format
 * that must be byte-identical is how one sale ends up with two receipts.
 */

@ApiTags('fiscalization')
@ApiBearerAuth()
@Controller()
export class FiscalizationController {
  private readonly logger = new Logger(FiscalizationController.name);

  constructor(
    @Inject(FISCAL_REGISTRATION_SERVICE_TOKEN)
    private readonly fiscalRegistrations: IFiscalRegistrationService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN)
    private readonly documentEmails: IOrderDocumentEmailService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN)
    private readonly orderBundleDocuments: IOrderBundleDocumentService,
    @Inject(SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN)
    private readonly salesDocumentSettings: ISalesDocumentSettingsService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService
  ) {}

  /**
   * The Fiscalization adapter's `ZeroValueLineSupport` declaration (#3930), so a
   * manual registration is composed exactly as the auto-issued one. `undefined`
   * means the adapter declares nothing OR could not be resolved; the failure is
   * logged and never fails the request.
   */
  private async resolveAcceptsZeroValueLine(connectionId: string): Promise<boolean | undefined> {
    try {
      return readZeroValueLineSupport(
        await this.integrationsService.getCapabilityAdapter<FiscalizationPort>(
          connectionId,
          'Fiscalization'
        )
      );
    } catch (error) {
      this.logger.warn(
        `Could not resolve connection ${connectionId}'s Fiscalization adapter for its zero-value ` +
          `line declaration; a gift is composed as if undeclared: ${
            error instanceof Error ? error.name : 'UnknownError'
          }`
      );
      return undefined;
    }
  }

  /**
   * The gift settings the order-source connection chose (#3930). A failed read of
   * the connection falls back to defaults; a failed read of the saved global
   * default refuses the registration (retryable) rather than guessing.
   */
  private async resolveGiftSettings(sourceConnectionId: string): Promise<GiftDocumentSettings> {
    const globalForm = await this.salesDocumentSettings
      .getGiftDocumentForm()
      .then((setting) => ({ form: setting.form, unitPrice: setting.unitPrice }))
      .catch((error: unknown) => {
        // Not defaulted: registering at the code default could print a 0.01 gift
        // the operator had set to be omitted, and a fiscal registration cannot be
        // taken back. A retry after the read recovers is the safe answer.
        this.logger.warn(
          `The saved gift document form could not be read; the registration is refused so it can be retried: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        throw codedHttpError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'GIFT_DOCUMENT_SETTING_UNAVAILABLE',
          'The gift document setting could not be read; retry the registration shortly'
        );
      });
    try {
      const source = await this.connectionPort.get(sourceConnectionId);
      return readGiftDocumentSettings(source.config, globalForm.form, globalForm.unitPrice);
    } catch (error) {
      this.logger.debug(
        `Gift settings lookup failed for connection ${sourceConnectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return readGiftDocumentSettings(undefined, globalForm.form, globalForm.unitPrice);
    }
  }

  /**
   * Resolve the delivery line for an order (#3905, ADR-082): the order-source
   * connection's per-country settings, then the fiscal connection's legacy
   * label, then the neutral default. A failed lookup degrades to the legacy
   * label and never blocks the registration.
   */
  private async resolveDeliveryLineFor(
    order: Order,
    sourceConnectionId: string,
    fiscalConnectionId: string
  ): Promise<ResolvedDeliveryLine> {
    let legacyName: string | undefined;
    let deliveryConfig: DeliveryOnDocumentsConfig | null = null;
    try {
      const fiscal = await this.connectionPort.get(fiscalConnectionId);
      legacyName = normalizeShippingLineName(fiscal.config.invoicing?.shippingLineName);
    } catch (error) {
      this.logger.debug(
        `Shipping-line label lookup failed for connection ${fiscalConnectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    try {
      const source = await this.connectionPort.get(sourceConnectionId);
      deliveryConfig = readDeliveryOnDocuments(source.config);
    } catch (error) {
      this.logger.debug(
        `Delivery settings lookup failed for connection ${sourceConnectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    return resolveDeliveryLine(deliveryConfig, {
      countryIso2: order.shippingAddress?.country,
      methodId: order.shipping?.methodId,
      legacyName,
    });
  }

  @Roles('admin')
  @Post('fiscal-registrations')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Ask for an order`s sale to be registered with a fiscalization provider',
    description:
      'ACCEPTS the registration; it does not perform it. The command is composed server-side ' +
      'from the order and enqueued as a `fiscalization.register` job, which the worker runs. ' +
      'A 202 therefore says the request was recorded and nothing more - never that the sale was ' +
      'registered, and never that it will be. Read the order`s registration state to learn the ' +
      'outcome. ' +
      'The exactly-once key is derived from (connection, order) and cannot be supplied by the ' +
      'caller, so a repeat joins the same job and can never produce a second registration of ' +
      'the same sale; an order that already carries a non-rejected document is refused with 409 ' +
      'at this point rather than by a job failing out of sight.',
  })
  @ApiResponse({
    status: 202,
    description: 'Registration accepted and enqueued',
    type: AcceptedFiscalRegistrationResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 409,
    description: 'The order already carries a sales document that is not terminally rejected',
  })
  @ApiResponse({ status: 422, description: 'The order cannot be composed into a registrable sale' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async register(
    @Body() dto: RegisterFiscalTransactionRequestDto
  ): Promise<AcceptedFiscalRegistrationResponseDto> {
    const record = await this.orders.getOrderRecord(dto.orderId);
    if (!record) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'ORDER_NOT_FOUND',
        `Order not found: ${dto.orderId}`,
        {
          orderId: dto.orderId,
        }
      );
    }

    await this.salesSpaceScope.assertMayWorkTogether(record.sourceConnectionId, dto.connectionId);
    const order = this.rehydrateOrder(record.internalOrderId, record);

    let command: RegisterTransactionCommand;
    try {
      // Composed HERE, not in the worker, so a sale that cannot be expressed as
      // a registrable command is refused while the operator is still looking at
      // it. Deferring the composition would turn a 422 into an accepted request
      // that fails later with nothing on screen to explain it.
      command = toRegisterTransactionCommand({
        order,
        connectionId: dto.connectionId,
        idempotencyKey: fiscalRegistrationIdempotencyKey(dto.connectionId, dto.orderId),
        // #3905, ADR-082: the same resolved delivery line the auto path uses.
        // Without it a manual registration always said `Shipping`, whatever
        // the operator had configured.
        deliveryLine: await this.resolveDeliveryLineFor(
          order,
          record.sourceConnectionId,
          dto.connectionId
        ),
        ...(await this.resolveGiftSettings(record.sourceConnectionId)),
        bundleDocument: await this.orderBundleDocuments.resolveForDocuments(
          record,
          record.sourceConnectionId
        ),
        acceptsZeroValueLine: await this.resolveAcceptsZeroValueLine(dto.connectionId),
        // #2260 review: a manual registration of a pre-rollout order must reach
        // the same verdict the manual invoice path does, so the marker travels
        // with the command rather than being re-derived (or lost) downstream.
        taxRateEra: record.taxRateEra,
        // #3187, ADR-073 decision 1: the persisted column, not the rehydrated
        // `order`'s billing/shipping address - the column is written only under
        // `OL_STORE_PII`, and reading the live address instead would leak the
        // number onto a receipt on an install that chose not to keep it.
        buyerTaxId: record.buyerTaxId,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }

    let accepted: FiscalRegistrationRequestAccepted;
    try {
      accepted = await this.fiscalRegistrations.requestRegistration(command, {
        sourceConnectionId: record.sourceConnectionId,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }
    await this.clearSalesDocumentBlock(dto.orderId);
    return accepted;
  }

  /**
   * Clear the order's persisted "why no document" reason once an operator has
   * asked for the receipt by hand (#3646), mirroring
   * `InvoicingController.clearSalesDocumentBlock`.
   *
   * Without it `trigger-model-manual` stayed on the order after the receipt
   * existed, and every surface that reads the reason - the `/orders` row, the
   * order panel, the pack bench - told the operator no document was made. The
   * auto-issue gate already declines to write it back for an order holding a
   * blocking receipt, so a clear here stays cleared.
   *
   * Clears the block ONLY (`preserve` the matched rule), for the reason the
   * invoicing sibling gives. Best-effort: the registration has already been
   * accepted, so a failure to clear must not turn a 202 into an error.
   */
  private async clearSalesDocumentBlock(orderId: string): Promise<void> {
    try {
      await this.orders.markSalesDocumentBlock(orderId, null, { action: 'preserve' });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Failed to clear the sales-document block after requesting a fiscal registration ` +
          `(swallowed): error=${errorName} orderId=${orderId}`
      );
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('fiscal-registrations')
  @ApiOperation({
    summary: 'List the fiscal registration records held by an order',
    description:
      'Newest-first, across every connection. Returns an empty list for an order nobody has asked ' +
      'to register - OpenLinker never asserts that an order requires a registration.',
  })
  @ApiResponse({ status: 200, type: [FiscalRegistrationResponseDto] })
  async listForOrder(@Query('orderId') orderId: string): Promise<FiscalRegistrationResponseDto[]> {
    if (typeof orderId !== 'string' || orderId.trim().length === 0) {
      throw orderIdRequired();
    }
    const records = await this.fiscalRegistrations.getByOrderId(orderId.trim());
    const now = new Date();
    return records.map((record) => this.toDto(record, now));
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('fiscal-registrations/:id')
  @ApiOperation({
    summary: 'Read one fiscal registration record by id',
    description:
      'Backs the fiscal-receipt half of the /sales-documents detail page (#3306) - mirrors ' +
      'GET /invoices/:invoiceId on the invoicing side. `getById` already existed on the service; ' +
      'this is the first route exposing it.',
  })
  @ApiResponse({ status: 200, type: FiscalRegistrationResponseDto })
  @ApiResponse({ status: 404, description: 'No record with this id' })
  async getById(@Param('id') id: string): Promise<FiscalRegistrationResponseDto> {
    let record;
    try {
      record = await this.fiscalRegistrations.getById(id);
    } catch (error) {
      throw this.toHttpException(error);
    }
    return this.toDto(record, new Date());
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('orders/:orderId/fiscal-registration')
  @ApiOperation({
    summary: 'Where this order`s registration is on one connection',
    description:
      'The poll target for a registration that outlives the request which asked for it. A PURE ' +
      'READ: it takes no lock, writes nothing, calls no provider and cannot cause a ' +
      'registration, so polling it is exactly as consequential as not polling it. ' +
      '`progress` distinguishes queued, running, stalled and each terminal outcome; the record ' +
      'is null while the work is queued, which is the normal state in the window this read ' +
      'exists for, not an error. It reports no estimate and no remaining time, because none is ' +
      'observable.',
  })
  @ApiResponse({ status: 200, type: FiscalRegistrationProgressResponseDto })
  async getRegistrationProgress(
    @Param('orderId') orderId: string,
    // Required, and connection-scoped for the same reason the exactly-once key
    // is. Without it the read could not tell a sale queued on this connection
    // from one nobody asked to register, and would have to answer with a value
    // that is sometimes false.
    @Query('connectionId', new ParseUUIDPipe()) connectionId: string
  ): Promise<FiscalRegistrationProgressResponseDto> {
    const trimmed = typeof orderId === 'string' ? orderId.trim() : '';
    if (trimmed.length === 0) {
      throw orderIdRequired();
    }
    const view = await this.fiscalRegistrations.getRegistrationProgress(trimmed, connectionId);
    return {
      progress: view.progress,
      record: view.record === null ? null : this.toDto(view.record),
      inFlight:
        view.inFlight === null
          ? null
          : {
              documentKind: view.inFlight.documentKind,
              connectionId: view.inFlight.connectionId,
              recordId: view.inFlight.recordId,
              since: view.inFlight.since.toISOString(),
            },
    };
  }

  @Roles('admin')
  @Post('fiscal-registrations/:id/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Settle an indeterminate registration by asking the provider',
    description:
      'The only sanctioned way out of an in-doubt outcome other than an operator decision. It ' +
      'looks the registration up at the provider by business coordinates - it is NEVER a resend, ' +
      'because resending a registration that already landed is the double registration this ' +
      'contract exists to prevent. Answers with exactly one of the four closed outcomes: ' +
      'resolved, not-found, unsupported, still-unknown. Only "resolved" writes to the record; ' +
      'the other three leave it exactly as it was, and none of them licenses a resend. A failed ' +
      'CHECK is not an outcome - it answers 502, so a transient network failure is never ' +
      'reported as the structural "unsupported".',
  })
  @ApiResponse({ status: 200, type: ReconcileFiscalRegistrationResponseDto })
  @ApiResponse({ status: 404, description: 'Registration record not found' })
  @ApiResponse({ status: 409, description: 'The record is not an in-doubt failure' })
  @ApiResponse({
    status: 502,
    description: 'The provider could not be asked; nothing changed and the check can be repeated',
  })
  async reconcile(
    @Param('id', ParseUUIDPipe) id: string
  ): Promise<ReconcileFiscalRegistrationResponseDto> {
    try {
      const result = await this.fiscalRegistrations.reconcileInDoubt(id);
      return { outcome: result.outcome, record: this.toDto(result.record) };
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Roles('admin')
  @Post('fiscal-registrations/:id/send-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Email a registered receipt to the buyer (#3550)',
    description:
      "Sent by OpenLinker's mailer. The message is OpenLinker's own SUMMARY of the receipt plus " +
      'the link to the legal e-receipt at the vendor, and says in terms that the summary is not ' +
      'the receipt. A registration that is not registered yet, or has no e-receipt link, is ' +
      "refused. The recipient defaults to the buyer's address on the order and can be edited. " +
      'A refusal carries a readable `message` and a machine `code`. ' +
      'At-least-once: there is no idempotency key, so a retried request (a double submit, a ' +
      'client retry after a timeout) sends the document again. Do not drive this route from ' +
      'an automation that expects at-most-once.',
  })
  @ApiResponse({ status: 200, type: SendInvoiceEmailResponseDto })
  @ApiResponse({
    status: 400,
    description: 'No recipient, or the recipient is not an email address',
  })
  @ApiResponse({ status: 404, description: 'Registration record not found' })
  @ApiResponse({ status: 409, description: 'The registration is not registered yet' })
  @ApiResponse({ status: 422, description: 'Registration failed, or there is no e-receipt link' })
  @ApiResponse({ status: 502, description: 'The mailer failed' })
  @ApiResponse({ status: 503, description: 'Email sending is not configured on this server' })
  async sendReceiptEmail(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendReceiptEmailRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<SendInvoiceEmailResponseDto> {
    const result = await this.documentEmails.sendReceiptEmail({
      registrationId: id,
      recipient: dto.recipient,
      locale: dto.locale,
      actorUserId: user.id,
    });
    if (result.status === 'refused') {
      throw toDocumentEmailException(result);
    }
    return { delivered: true, recipient: result.recipient, sentVia: result.sentVia };
  }

  /**
   * Rehydrate the typed `Order` from the persisted snapshot. A snapshot that
   * cannot be rehydrated is a 422 with a generic message - never an echo of the
   * snapshot contents.
   *
   * `requireBuyer: false` because a fiscal registration NAMES NO BUYER. The
   * shared rehydrator's buyer gate is an invoicing rule (an invoice must carry a
   * buyer profile); applied here it made the whole capability unusable under
   * `OL_STORE_PII=false`, where every persisted address is `[REDACTED]` - every
   * attempt 422'd with no way forward - and it made `toRecipient`'s documented
   * "normal under a hash-only PII configuration" branch unreachable. Nothing
   * redacted leaks as a result: the command composer reads only `customerEmail`
   * (omitted entirely under hash-only mode) and `shippingAddress.phone` (absent
   * from a sanitized address), so the recipient simply resolves to `null`.
   */
  private rehydrateOrder(orderId: string, record: OrderRecord): Order {
    try {
      return orderFromReadySnapshot(record, { requireBuyer: false });
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) {
        throw codedHttpError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'FISCAL_ORDER_DETAILS_UNAVAILABLE',
          `Order ${orderId} details are unavailable for fiscal registration`,
          { orderId }
        );
      }
      throw error;
    }
  }

  private toHttpException(error: unknown): Error {
    if (error instanceof MissingIdempotencyKeyException) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'FISCAL_IDEMPOTENCY_KEY_MISSING',
        error.message
      );
    }
    if (error instanceof BundleSplitUnknownError) {
      return new UnprocessableEntityException({
        message: error.message,
        error: 'BundleSplitUnknownError',
        reason: 'bundle-split-unknown',
        retryable: false,
        lineId: error.lineId,
      });
    }
    if (error instanceof InvalidFiscalLineError) {
      return codedHttpError(HttpStatus.UNPROCESSABLE_ENTITY, 'FISCAL_LINE_INVALID', error.message);
    }
    if (error instanceof UnsupportedFiscalPriceTreatmentError) {
      return codedHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'FISCAL_PRICE_TREATMENT_UNSUPPORTED',
        error.message
      );
    }
    if (error instanceof FiscalRegistrationRecordNotFoundException) {
      return codedHttpError(HttpStatus.NOT_FOUND, 'FISCAL_REGISTRATION_NOT_FOUND', error.message);
    }
    // #2522: the provider could not be ASKED. Upstream, not us, and retryable -
    // so 502 rather than a 500 an operator can only read as "OpenLinker broke",
    // and deliberately NOT one of the four reconcile outcomes.
    if (error instanceof FiscalReconcileCheckFailedException) {
      return codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'FISCAL_RECONCILE_CHECK_FAILED',
        error.message,
        {
          recordId: error.recordId,
          connectionId: error.connectionId,
        }
      );
    }
    if (error instanceof FiscalRegistrationNotInDoubtException) {
      return codedHttpError(HttpStatus.CONFLICT, 'FISCAL_REGISTRATION_NOT_IN_DOUBT', error.message);
    }
    if (error instanceof OrderAlreadyRegisteredException) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'ORDER_ALREADY_HAS_FISCAL_RECEIPT',
        error.message,
        undefined,
        {
          registeringConnectionId: error.registeringConnectionId,
          blockingRecordId: error.blockingRecordId,
          blockingStatus: error.blockingStatus,
        }
      );
    }
    // #2157, ADR-041 §3a/3b: the order already has an INVOICE — a different
    // sales-document kind — on an invoicing connection; also a 409.
    if (error instanceof OrderAlreadyHasInvoiceException) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'ORDER_ALREADY_INVOICED',
        error.message,
        undefined,
        {
          issuingConnectionId: error.invoicingConnectionId,
          blockingInvoiceId: error.blockingInvoiceId,
          blockingStatus: error.blockingStatus,
        }
      );
    }
    // #2157: a concurrent registration/issuance holds the per-order lock and
    // has persisted nothing yet — retryable, same 409 treatment.
    if (error instanceof FiscalRegistrationContendedException) {
      return codedHttpError(HttpStatus.CONFLICT, 'FISCAL_REGISTRATION_CONTENDED', error.message, {
        orderId: error.orderId,
      });
    }
    // #3960: the request would change nothing, so it is refused rather than
    // answered with a 202 an operator reads as success.
    if (error instanceof FiscalRegistrationNotRestartableException) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'FISCAL_REGISTRATION_NOT_RESTARTABLE',
        error.message,
        {
          orderId: error.orderId,
          recordId: error.recordId,
        }
      );
    }
    // Capability resolution / enablement faults are a connection CONFIGURATION
    // problem, not a registration rejection. Propagate them uncaught so the
    // global exception filter classifies them - do not mis-map to a generic 422.
    return error instanceof Error ? error : new Error(String(error));
  }

  /**
   * Explicit allowlist projection; `errorMessage` is deliberately not exposed.
   *
   * `inFlight` is DERIVED here rather than persisted (#2521): it is a question
   * about now, and the record's own `isLeaseLive` is the same predicate the
   * write path claims against, so the operator-facing reading and the one a
   * second attempt would hit cannot drift.
   *
   * `now` is passed in so every row of one response is evaluated against the
   * same instant.
   *
   * Derived here rather than routed through `IFiscalRegistrationService`'s
   * `getInFlightRegistration`: this endpoint already holds the order's records,
   * so the seam would repeat the read to answer a question already answerable.
   * Both go through `isLeaseLive`, so the two cannot disagree. The seam exists
   * for the caller that has an order id and no records.
   */
  private toDto(
    record: FiscalRegistrationRecord,
    now: Date = new Date()
  ): FiscalRegistrationResponseDto {
    return {
      id: record.id,
      connectionId: record.connectionId,
      orderId: record.orderId,
      providerType: record.providerType,
      idempotencyKey: record.idempotencyKey,
      attempt: record.attempt,
      previousAttemptId: record.previousAttemptId,
      status: record.status,
      providerReference: record.providerReference,
      documentReference: record.documentReference,
      signingIdentity: record.signingIdentity,
      registeredAt: record.registeredAt ? record.registeredAt.toISOString() : null,
      regimeExtras: record.regimeExtras,
      artefacts: record.artefacts,
      failureMode: record.failureMode,
      failureReason: record.failureReason,
      // The web UI hides these behind orders:write, but that is presentation,
      // not authorization: every role that can read the record receives them,
      // so only PII-free codes and non-secret tokens may ever live here.
      // Copied field by field so a key added to the core type later cannot
      // reach a response without being named here first.
      providerFailureDetails: record.providerFailureDetails
        ? {
            errorCode: record.providerFailureDetails.errorCode,
            deviceErrorCode: record.providerFailureDetails.deviceErrorCode,
            documentId: record.providerFailureDetails.documentId,
            hint: record.providerFailureDetails.hint,
          }
        : null,
      inFlight: record.isLeaseLive(now),
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}

function orderIdRequired(): HttpException {
  return codedHttpError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'orderId is required',
    undefined,
    {
      fields: [{ path: 'orderId', code: 'isNotEmpty' }],
    }
  );
}
