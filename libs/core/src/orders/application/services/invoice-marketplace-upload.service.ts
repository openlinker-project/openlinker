/**
 * Invoice Marketplace Upload Service (#3549)
 *
 * Attaches an issued sales document to the marketplace order it was issued for,
 * so the buyer sees it there. Best-effort by construction: it runs as its own
 * job after issuance, never inside it, so nothing here can disturb a committed
 * fiscal document.
 *
 * Lives in `orders`, not `invoicing`, for the same reason the auto-issue
 * trigger REPORTS its outcome instead of persisting it: this needs the order
 * record and the marketplace adapter, and `InvoicingModule` must never import an
 * orders token (the one-way edge `invoicing-auto-issue-boot.int-spec.ts`
 * guards). `OrdersModule` already imports `InvoicingModule`, so the dependency
 * runs the permitted way, through `IInvoiceService` and `IInvoiceAttachmentService`.
 *
 * Order of work is deliberate. First the source is asked whether it can take a
 * billing document at all: the job is enqueued for every issued document
 * whatever the order's source, and a source with neither an uploader nor a
 * linker settles `unsupported` straight away - before the document is
 * downloaded from the provider and before any wait for clearance, so a shop
 * order never costs a provider read or walks a retry ladder for an upload that
 * could never happen. Then the attachment is resolved BEFORE the attempt is
 * claimed, so a document that is merely not ready yet answers `waiting` without
 * touching the row - polling for the authority's clearance must not burn
 * attempts or read as a failure. Only then is the attempt claimed, which is the
 * at-most-once point.
 *
 * Real bytes go through the uploader. A document the provider only offers as a
 * link goes through the linker instead, when the marketplace has one and the
 * url is one a buyer can open ({@link isShareableBillingDocumentUrl}); the url
 * is handed over as it is and never fetched. A file still wins over a link.
 *
 * A source that can take no billing document may get it by email to the buyer
 * instead (#4768), when `isDocumentEmailToBuyerOn` says so for the connection:
 * the PDF attached, or the link. The same row records it, so the order says how
 * the document reached the buyer, and the same claim keeps it to one email per
 * document. The row moves to `emailing` BEFORE the send and that state is never
 * claimed again, so neither a retry nor a crash during the send can email the
 * buyer twice. The send itself is `IOrderDocumentEmailService`, which records
 * every attempt in `document_email_deliveries`.
 *
 * @module libs/core/src/orders/application/services
 * @implements {IInvoiceMarketplaceUploadService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  IIdentifierMappingService,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  CORE_ENTITY_TYPE,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { JobEnqueuePort, JOB_ENQUEUE_TOKEN } from '@openlinker/core/sync';
import {
  IInvoiceService,
  INVOICE_SERVICE_TOKEN,
  INVOICE_ATTACHMENT_SERVICE_TOKEN,
  type IInvoiceAttachmentService,
} from '@openlinker/core/invoicing';
import type {
  IInvoiceMarketplaceUploadService,
  InvoiceMarketplaceUploadResult,
} from '../interfaces/invoice-marketplace-upload.service.interface';
import { IOrderRecordService } from '../interfaces/order-record.service.interface';
import { IOrderDocumentEmailService } from '../interfaces/order-document-email.service.interface';
import type { OrderSourcePort } from '../../domain/ports/order-source.port';
import { isOrderBillingDocumentUploader } from '../../domain/ports/capabilities/order-billing-document-uploader.capability';
import { isOrderBillingDocumentLinker } from '../../domain/ports/capabilities/order-billing-document-linker.capability';
import { isOrderEmailReachesBuyer } from '../../domain/ports/capabilities/buyer-messaging.capability';
import { InvoiceMarketplaceUploadRepositoryPort } from '../../domain/ports/invoice-marketplace-upload-repository.port';
import {
  SETTLED_UPLOAD_STATUSES,
  type InvoiceEmailToBuyerOutcome,
  type InvoiceMarketplaceUpload,
  type InvoiceMarketplaceUploadFailureCode,
  type RecordInvoiceMarketplaceUploadOutcome,
} from '../../domain/types/invoice-marketplace-upload.types';
import { isDocumentEmailToBuyerOn } from '../../domain/types/document-email-to-buyer.types';
import {
  isShareableBillingDocumentUrl,
  type UploadBillingDocumentResult,
} from '../../domain/types/order-billing-document.types';
import {
  INVOICE_MARKETPLACE_UPLOAD_REPOSITORY_TOKEN,
  ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
} from '../../orders.tokens';

/** Characters a marketplace file name should not carry; the number may hold `/`. */
const UNSAFE_FILE_NAME_CHARS = /[^A-Za-z0-9._-]+/g;

@Injectable()
export class InvoiceMarketplaceUploadService implements IInvoiceMarketplaceUploadService {
  private readonly logger = new Logger(InvoiceMarketplaceUploadService.name);

  constructor(
    @Inject(INVOICE_MARKETPLACE_UPLOAD_REPOSITORY_TOKEN)
    private readonly uploads: InvoiceMarketplaceUploadRepositoryPort,
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoices: IInvoiceService,
    @Inject(INVOICE_ATTACHMENT_SERVICE_TOKEN)
    private readonly attachments: IInvoiceAttachmentService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort,
    @Inject(ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN)
    private readonly documentEmails: IOrderDocumentEmailService
  ) {}

  async enqueueUpload(
    invoiceId: string,
    options: { retry?: boolean; cleared?: boolean } = {}
  ): Promise<'enqueued' | 'skipped' | 'failed'> {
    try {
      const invoice = await this.invoices.getInvoiceById(invoiceId);
      if (invoice === null) return 'skipped';
      const order = await this.orders.getOrderRecord(invoice.orderId);
      if (order === null) return 'skipped';
      const idempotencyKey = options.retry
        ? `invoice-upload:${invoiceId}:retry:${Date.now()}`
        : options.cleared
          ? `invoice-upload:${invoiceId}:cleared`
          : `invoice-upload:${invoiceId}`;
      await this.jobEnqueue.enqueueJob({
        jobType: 'invoicing.marketplaceUpload',
        connectionId: order.sourceConnectionId,
        payload: { schemaVersion: 1, invoiceId },
        idempotencyKey,
      });
      return 'enqueued';
    } catch (error) {
      this.logger.error(
        `Could not enqueue the marketplace upload for invoice ${invoiceId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return 'failed';
    }
  }

  async upload(invoiceId: string): Promise<InvoiceMarketplaceUploadResult> {
    const invoice = await this.invoices.getInvoiceById(invoiceId);
    if (invoice === null) return { kind: 'skipped', reason: 'invoice-not-found' };

    const order = await this.orders.getOrderRecord(invoice.orderId);
    if (order === null) return { kind: 'skipped', reason: 'order-not-found' };

    // A row that is already terminal needs nothing, and resolving the
    // attachment downloads the document from the provider - two triggers (the
    // first job and the clearance) must not cost two downloads for one upload.
    // The claim below still decides; this only avoids wasted work.
    const existing = await this.uploads.findByInvoiceId(invoiceId);
    if (
      existing.some(
        (row) =>
          row.targetConnectionId === order.sourceConnectionId &&
          SETTLED_UPLOAD_STATUSES.includes(row.status)
      )
    ) {
      return { kind: 'skipped', reason: 'already-settled' };
    }

    // An unresolved adapter is transient and says nothing about capabilities,
    // so it does not settle `unsupported`; it is recorded once the attempt is
    // claimed, below.
    const adapter = await this.resolveAdapter(order.sourceConnectionId);
    if (
      adapter !== 'unresolved' &&
      !isOrderBillingDocumentUploader(adapter) &&
      !isOrderBillingDocumentLinker(adapter)
    ) {
      const emailToBuyer = await this.readEmailToBuyer(order.sourceConnectionId, adapter);
      if (emailToBuyer === 'unreadable') {
        const claimedUnreadable = await this.uploads.claimAttempt(
          invoiceId,
          order.sourceConnectionId
        );
        if (claimedUnreadable === null) return { kind: 'skipped', reason: 'already-settled' };
        return this.settle(claimedUnreadable, {
          status: 'failed',
          lastFailureCode: 'adapter-unresolved',
        });
      }
      if (emailToBuyer) return this.emailToBuyer(invoiceId, order.sourceConnectionId);
      const claimedUnsupported = await this.uploads.claimAttempt(
        invoiceId,
        order.sourceConnectionId
      );
      if (claimedUnsupported === null) return { kind: 'skipped', reason: 'already-settled' };
      return this.settle(claimedUnsupported, { status: 'unsupported' });
    }

    const attachment = await this.attachments.resolveAttachment(invoiceId);
    if (attachment !== null && attachment.state === 'waiting') return { kind: 'waiting' };

    // `null` = terminal, or another attempt holds the row right now; either way
    // there is nothing for this run to send.
    const claimed = await this.uploads.claimAttempt(invoiceId, order.sourceConnectionId);
    if (claimed === null) return { kind: 'skipped', reason: 'already-settled' };

    // Nothing to send: no file, and no link a buyer could open. Recorded as
    // having no file, which stays claimable - the provider may produce one
    // later. A link is never fetched to turn it into a file: that would open an
    // outbound-fetch surface on a provider-controlled url.
    if (
      attachment === null ||
      (attachment.state !== 'pdf' &&
        !(attachment.state === 'link' && isShareableBillingDocumentUrl(attachment.url)))
    ) {
      return this.settle(claimed, { status: 'no-file' });
    }

    const externalOrderId = await this.resolveExternalOrderId(
      invoice.orderId,
      order.sourceConnectionId
    );
    if (externalOrderId === null) {
      return this.settle(claimed, { status: 'failed', lastFailureCode: 'order-unmapped' });
    }

    if (adapter === 'unresolved') {
      return this.settle(claimed, { status: 'failed', lastFailureCode: 'adapter-unresolved' });
    }

    const documentNumber = invoice.documentNumber ?? invoice.providerInvoiceNumber ?? invoice.id;
    let result: UploadBillingDocumentResult;
    try {
      if (attachment.state === 'pdf') {
        if (!isOrderBillingDocumentUploader(adapter)) {
          return this.settle(claimed, { status: 'unsupported' });
        }
        result = await adapter.uploadBillingDocument({
          externalOrderId,
          documentNumber,
          fileName: toFileName(documentNumber),
          contentType: attachment.contentType,
          content: attachment.content,
        });
      } else {
        // A marketplace that takes files but no links has not refused the
        // document: a file may still appear for it, so it stays claimable.
        if (!isOrderBillingDocumentLinker(adapter)) {
          return this.settle(
            claimed,
            isOrderBillingDocumentUploader(adapter)
              ? { status: 'no-file' }
              : { status: 'unsupported' }
          );
        }
        result = await adapter.attachBillingDocumentLink({
          externalOrderId,
          documentNumber,
          url: attachment.url,
        });
      }
    } catch (error) {
      // An adapter is meant to answer through the result; a throw is an
      // unmodelled condition, which a retry can still change. The message is
      // logged and never persisted (it can carry order data).
      this.logger.warn(
        `Billing document upload threw for invoice ${invoiceId} on connection ` +
          `${order.sourceConnectionId}: ${error instanceof Error ? error.message : String(error)}`
      );
      return this.settle(claimed, { status: 'failed', lastFailureCode: 'transient' });
    }
    return this.settle(claimed, toOutcome(result));
  }

  getStatus(invoiceId: string): Promise<InvoiceMarketplaceUpload[]> {
    return this.uploads.findByInvoiceId(invoiceId);
  }

  private async settle(
    claimed: InvoiceMarketplaceUpload,
    outcome: RecordInvoiceMarketplaceUploadOutcome
  ): Promise<InvoiceMarketplaceUploadResult> {
    const applied = await this.uploads.recordOutcome(claimed.id, claimed.attempts, outcome);
    if (!applied) {
      // Another attempt settled the row, or took it over after our lease ran
      // out; its answer stands and ours must not overwrite it.
      return { kind: 'skipped', reason: 'already-settled' };
    }
    return {
      kind: 'settled',
      status: outcome.status,
      failureCode: outcome.lastFailureCode ?? null,
    };
  }

  /**
   * Email the document to the buyer (#4768). The document is read once, before
   * the claim, so a document that is not ready yet answers `waiting` without
   * touching the row, and the same bytes go into the email.
   */
  private async emailToBuyer(
    invoiceId: string,
    connectionId: string
  ): Promise<InvoiceMarketplaceUploadResult> {
    const attachment = await this.attachments.resolveAttachment(invoiceId);
    if (attachment !== null && attachment.state === 'waiting') return { kind: 'waiting' };

    const claimed = await this.uploads.claimAttempt(invoiceId, connectionId);
    if (claimed === null) return { kind: 'skipped', reason: 'already-settled' };

    if (
      attachment === null ||
      (attachment.state !== 'pdf' &&
        !(attachment.state === 'link' && isShareableBillingDocumentUrl(attachment.url)))
    ) {
      return this.settle(claimed, { status: 'no-file' });
    }

    // Before the send: an `emailing` row is never claimed again.
    const marked = await this.uploads.recordOutcome(claimed.id, claimed.attempts, {
      status: 'emailing',
    });
    if (!marked) return { kind: 'skipped', reason: 'already-settled' };

    let outcome: InvoiceEmailToBuyerOutcome;
    try {
      const result = await this.documentEmails.sendInvoiceEmail({
        invoiceId,
        actorUserId: null,
        attachment,
      });
      // `send-failed` is the only refusal that can follow a send that started;
      // every other refusal is decided before anything leaves OpenLinker.
      outcome =
        result.status === 'sent'
          ? 'emailed'
          : result.reason === 'send-failed'
            ? 'email-failed'
            : 'email-not-sent';
    } catch (error) {
      // An unmodelled throw may come after the send, so it is not retried.
      this.logger.warn(
        `Emailing invoice ${invoiceId} to the buyer threw on connection ${connectionId}: ` +
          `${error instanceof Error ? error.name : 'UnknownError'}`
      );
      outcome = 'email-failed';
    }
    const applied = await this.uploads.recordEmailOutcome(claimed.id, claimed.attempts, outcome);
    if (!applied) return { kind: 'skipped', reason: 'already-settled' };
    return { kind: 'settled', status: outcome, failureCode: null };
  }

  /**
   * Whether this connection emails a document it cannot hold; `'unreadable'`
   * when the connection could not be read, which a retry can change.
   */
  private async readEmailToBuyer(
    connectionId: string,
    adapter: OrderSourcePort
  ): Promise<boolean | 'unreadable'> {
    try {
      const { connection } = await this.integrations.getAdapter(connectionId);
      return isDocumentEmailToBuyerOn({
        config: connection.config,
        orderEmailReachesBuyer: isOrderEmailReachesBuyer(adapter),
      });
    } catch (error) {
      this.logger.warn(
        `Could not read connection ${connectionId} for the document email setting: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return 'unreadable';
    }
  }

  private async resolveExternalOrderId(
    internalOrderId: string,
    sourceConnectionId: string
  ): Promise<string | null> {
    const mappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Order,
      internalOrderId
    );
    return (
      mappings.find((mapping) => mapping.connectionId === sourceConnectionId)?.externalId ?? null
    );
  }

  /**
   * `'unresolved'` = the adapter could not be built, which is a transient
   * condition (a disabled connection, a credential refresh). Which document
   * capabilities it has is the caller's question.
   */
  private async resolveAdapter(connectionId: string): Promise<OrderSourcePort | 'unresolved'> {
    let adapter: OrderSourcePort;
    try {
      adapter = await this.integrations.getCapabilityAdapter<OrderSourcePort>(
        connectionId,
        'OrderSource'
      );
    } catch (error) {
      this.logger.warn(
        `Could not resolve the order source for connection ${connectionId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return 'unresolved';
    }
    return adapter;
  }
}

const toFileName = (documentNumber: string): string => {
  const base = documentNumber.replace(UNSAFE_FILE_NAME_CHARS, '-').replace(/^-+|-+$/g, '');
  return `${base.length > 0 ? base : 'document'}.pdf`;
};

const toOutcome = (result: UploadBillingDocumentResult): RecordInvoiceMarketplaceUploadOutcome => {
  switch (result.outcome) {
    case 'uploaded':
    case 'already-present':
      return { status: 'uploaded' };
    case 'unsupported':
      return { status: 'unsupported' };
    case 'rejected':
      return {
        status: 'failed',
        lastFailureCode: 'rejected' satisfies InvoiceMarketplaceUploadFailureCode,
      };
    case 'transient-failure':
      return {
        status: 'failed',
        lastFailureCode: 'transient' satisfies InvoiceMarketplaceUploadFailureCode,
      };
  }
};
