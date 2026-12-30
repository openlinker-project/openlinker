/**
 * Bench Documents Controller (#2418, `W3b-5`, spec § 2.6)
 *
 * What goes INSIDE the box, what goes ON it, and which finished boxes cannot go
 * out at all.
 *
 * ## The bench PRINTS; it never ISSUES (story F1)
 *
 * No route here creates a document, and this wave adds no sales-document
 * trigger. Trigger models are `manual | auto-on-paid | auto-on-shipped |
 * batched`; there is no "on packed", because packing is not a fiscal event.
 *
 * ## The invoice route is work-scoped, and that is what makes it grantable
 *
 * #2413 excluded `packer` from `GET /invoices/:invoiceId/document`, which left
 * the bench unable to print the invoice it is supposed to put in the box. This
 * is the replacement: it takes a **work id**, resolves the parcel's own order,
 * and serves that order's latest issued document. There is no `invoiceId`
 * parameter, so the route cannot be walked to reach anybody else's paperwork —
 * *"the bench reaches the parcel through the work, never by enumerating a
 * register"*, which is #2413's own principle rather than a new one.
 *
 * ## The receipt route is work-scoped for the same reason (#3646)
 *
 * `downloadReceipt` takes a work id and serves the artefact of that order's own
 * registered receipt - the one the documents read reports - via
 * `ISalesDocumentViewService`, never the fiscal registration service, which is
 * a write surface `bench-never-issues.spec.ts` keeps out of this directory. A
 * link comes back as JSON rather than a redirect: the client fetches with a
 * bearer token, and a redirect would leave it nothing to put in a plain link.
 *
 * ## The invoice print is stamped, best-effort (pack-bench completion)
 *
 * `FulfillmentWork.invoicePrintedAt` records the FIRST time this route served
 * bytes, fill-in-when-NULL so a reprint never moves it. The stamp is written
 * AFTER the document is already in hand and wrapped in its own try/catch: a
 * print that worked and a stamp that failed must serve the exact same 200 a
 * stamp that succeeded would have, because the packer's box does not care
 * whether OpenLinker remembered it printed the invoice.
 *
 * ## The label print is stamped HERE, never on the general shipment route
 *
 * `GET /shipments/:id/label` serves any caller for any reason — it carries no
 * `@Roles`, a viewer may legitimately download a label to look at it, and a
 * script re-reading it proves nothing about a packer's box. A fetch there is
 * therefore not evidence anyone printed anything, and stamping it there was
 * the bug: it silenced `BenchCompletionPanel`'s "the label is not printed"
 * confirmation on a box a packer never actually printed a label for. This
 * route is the ONLY place `FulfillmentWork.labelPrintedAt` is written — it is
 * reachable solely through the work, by the bench, the same shape the invoice
 * stamp above already has — and it resolves the shipment the SAME way the
 * documents read does (`IBenchDocumentsService.getDocuments`'s label view),
 * never by taking a caller-supplied shipment id, so this route cannot be
 * walked to print — and stamp — another parcel's label.
 *
 * @module apps/api/src/bench/http
 */
import {
  Query, Controller, Get, Inject, Param, Res, StreamableFile, HttpStatus, UseGuards, UseInterceptors } from '@nestjs/common';
import { Response } from 'express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  FULFILLMENT_VERIFICATION_SERVICE_TOKEN,
  FulfillmentWorkNotFoundError,
  type FulfillmentWorkView,
  type IFulfillmentVerificationService,
} from '@openlinker/core/fulfillment';
import {
  INVOICE_SERVICE_TOKEN,
  isRegulatoryDocumentReader,
  supportsRegulatoryDocumentKind,
  UnsupportedRegulatoryDocumentKindError,
  type IInvoiceService,
  type InvoicingPort,
} from '@openlinker/core/invoicing';
import { INTEGRATIONS_SERVICE_TOKEN, IIntegrationsService } from '@openlinker/core/integrations';
import {
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
  type ISalesDocumentViewService,
} from '@openlinker/core/orders';
import {
  SHIPMENT_LABEL_SERVICE_TOKEN,
  type IShipmentLabelService,
} from '@openlinker/core/shipping';
import { ROLE_PERMISSIONS } from '@openlinker/core/users';
import { Logger } from '@openlinker/shared/logging';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { extensionForContentType } from '../../shipping/http/shipment.controller';
import {
  BENCH_DOCUMENTS_SERVICE_TOKEN,
  type IBenchDocumentsService,
} from '../application/interfaces/bench-documents.service.interface';
import {
  BENCH_PARCEL_SERVICE_TOKEN,
  type IBenchParcelService,
} from '../application/interfaces/bench-parcel.service.interface';
import { BenchParcelNotAtThisBenchError } from '../application/services/bench-parcel.service';
import type {
  BenchDocumentsView,
  BenchUnlabelledParcelListView,
} from '../application/types/bench-parcel.types';
import {
  BenchDocumentsResponseDto,
  BenchReceiptLinkResponseDto,
  BenchUnlabelledParcelListResponseDto,
} from './dto/bench-documents-response.dto';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { benchInvoiceNotPrintable, benchParcelNotFound, benchSlipNotAvailable } from './bench-errors';
import { BenchPackingSlipService } from '../application/services/bench-packing-slip.service';
import { BenchWorkFilterDto } from './dto/bench-work-filter.dto';
import { BenchAccessGuard } from './bench-access.guard';
import { HideOriginInterceptor } from './hide-origin.interceptor';

// The invoice and receipt Content-Type is adapter-declared, ultimately a
// provider's own value. Only types a browser displays without executing
// anything open inline; `text/html` or `image/svg+xml` inline would render
// provider-controlled markup on the OpenLinker origin, on a route a `packer`
// reaches, so everything else is served as a download. An allow-list rather
// than a deny-list, as the product-image proxy does, so an unforeseen type
// fails safe.
const INLINE_SAFE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

@ApiBearerAuth()
@ApiTags('bench')
@Controller('bench')
@UseGuards(BenchAccessGuard)
@UseInterceptors(HideOriginInterceptor)
export class BenchDocumentsController {
  private readonly logger = new Logger(BenchDocumentsController.name);

  constructor(
    @Inject(BENCH_DOCUMENTS_SERVICE_TOKEN)
    private readonly documents: IBenchDocumentsService,
    @Inject(BENCH_PARCEL_SERVICE_TOKEN)
    private readonly parcels: IBenchParcelService,
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoices: IInvoiceService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(FULFILLMENT_VERIFICATION_SERVICE_TOKEN)
    private readonly verification: IFulfillmentVerificationService,
    @Inject(SHIPMENT_LABEL_SERVICE_TOKEN)
    private readonly labelDocuments: IShipmentLabelService,
    @Inject(SALES_DOCUMENT_VIEW_SERVICE_TOKEN)
    private readonly salesDocuments: ISalesDocumentViewService,
    private readonly packingSlips: BenchPackingSlipService
  ) {}

  @Get('work/:workId/documents')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'The paper that belongs with this parcel',
    description:
      'The sales document (invoice or fiscal receipt, in any status) and the label that goes on ' +
      'the box, each with its own state. A missing document is NAMED — in the sales-document ' +
      'vocabulary the rest of the ' +
      'product already uses — and never blocks packing: a tax-rate gap is an office problem the ' +
      'packer cannot fix. A packed parcel with no label is a real state, reported here and on ' +
      'GET /bench/unlabelled-parcels, which dispatch reads too.',
  })
  @ApiResponse({ status: 200, type: BenchDocumentsResponseDto })
  @ApiResponse({ status: 404, description: 'No such parcel at this bench' })
  async getDocuments(
    @Param('workId') workId: string,
    @CurrentUser() user?: AuthenticatedUser
  ): Promise<BenchDocumentsResponseDto> {
    const work = await this.resolveWork(workId);
    const view = await this.documents.getDocuments(work, this.hasShipmentsWrite(user));
    return this.toDto(view);
  }

  @Get('work/:workId/documents/invoice')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: "Print this parcel's invoice",
    description:
      "The rendered document for the parcel's own order — the replacement for the invoicing " +
      'register route a packer may not reach. It creates nothing: the document was issued long ' +
      'before the tote arrived. 409 when the provider produces no printable rendering, which the ' +
      'documents read above reports up front as `issued-not-printable` so a packer is never told ' +
      '"ready to print" and then refused.',
  })
  @ApiProduces('application/pdf', 'text/html')
  @ApiResponse({ status: 200, description: 'Document bytes (Content-Type per provider)' })
  @ApiResponse({ status: 404, description: 'No such parcel, or no issued invoice for its order' })
  @ApiResponse({
    status: 409,
    description:
      'The provider cannot produce a printable document — it renders none, or it could not be ' +
      'reached at all. One neutral refusal for both, because the remedy is the same and the ' +
      "provider's own words must not reach a packer.",
  })
  async downloadInvoice(
    @Param('workId') workId: string,
    @Res({ passthrough: true }) res: Response
  ): Promise<StreamableFile> {
    const work = await this.resolveWork(workId);
    const record = await this.invoices.getLatestIssuedInvoiceForOrder(work.orderId);
    if (record === null) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'BENCH_INVOICE_NOT_ISSUED',
        'No issued invoice for this parcel’s order',
        { workId }
      );
    }

    // The degrade path the READ already has (#2905 review). `canRenderDocument`
    // catches an unresolvable adapter and reports `issued-not-printable`; here
    // an unreachable one — a disabled connection, a credential failure — became
    // a 500 carrying the provider's own message, on the one surface whose whole
    // point is keeping provider prose away from a `packer`. Same neutral
    // refusal the read advertises, and the cause is logged rather than served.
    let adapter: InvoicingPort;
    try {
      adapter = await this.integrations.getCapabilityAdapter<InvoicingPort>(
        record.connectionId,
        'Invoicing'
      );
    } catch (error) {
      this.logger.warn(
        `bench_invoice_adapter_unresolved workId=${workId} connectionId=${record.connectionId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      throw benchInvoiceNotPrintable(workId);
    }
    if (
      record.regulatoryStatus !== 'accepted' ||
      !isRegulatoryDocumentReader(adapter) ||
      // The same test the read applies (#3648): a reader that only has a
      // confirmation document must not be asked for a rendering.
      !supportsRegulatoryDocumentKind(adapter, 'rendered')
    ) {
      // 409, matching what this route ADVERTISES (#2905 review). It threw 404,
      // which contradicted the `@ApiResponse` two decorators up — reported not
      // matching enforced, on a published contract — and additionally collapsed
      // into "no such parcel at this bench", a different instruction to the
      // packer: one says look somewhere else, the other says send the box
      // without it. The parcel exists; the provider cannot render it.
      //
      // Deliberately NOT falling back to the `source` document: that is
      // machine-readable XML, and handing a packer XML to fold into a box is
      // worse than telling them there is nothing to print.
      throw benchInvoiceNotPrintable(workId);
    }

    // Defence in depth: an adapter that declares no kind hint but still refuses
    // `rendered` is a 409 like any other "nothing printable", never a 500.
    let document: Awaited<ReturnType<typeof adapter.getRegulatoryDocument>>;
    try {
      document = await adapter.getRegulatoryDocument(record, 'rendered');
    } catch (error) {
      if (error instanceof UnsupportedRegulatoryDocumentKindError) {
        throw benchInvoiceNotPrintable(workId);
      }
      throw error;
    }

    // Best-effort (pack-bench completion): the print itself already succeeded above, so a
    // failure to STAMP that it happened must never turn a working download
    // into a 500, or delay it further than one indexed UPDATE. Fill-in-when-
    // NULL on the repository side means a reprint is a harmless no-op here
    // too — this call site never needs to know which.
    try {
      await this.verification.markInvoicePrinted(work.id, new Date());
    } catch (error) {
      this.logger.warn(
        `bench_invoice_print_stamp_failed workId=${workId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }

    this.setProviderDocumentHeaders(res, document.contentType, `invoice-${record.id}`);
    return new StreamableFile(Buffer.from(document.content));
  }

  @Get('work/:workId/documents/packing-slip')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: "Print this gift parcel's packing slip, without prices",
    description:
      'An A4 PDF for a gift order (#4369): the recipient, what is in THIS box and the buyer message when ' +
      'there is one. It carries no price, total or currency, and no address beyond what the label already ' +
      'carries. Stamps `slipPrintedAt` the first time bytes are served, best-effort, like the label route. ' +
      '404 `BENCH_SLIP_NOT_AVAILABLE` for an order that is not a gift.',
  })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'PDF bytes' })
  @ApiResponse({ status: 404, description: 'No such parcel, or its order is not a gift' })
  async downloadPackingSlip(
    @Param('workId') workId: string,
    @Res({ passthrough: true }) res: Response
  ): Promise<StreamableFile> {
    const work = await this.resolveWork(workId);
    const pdf = await this.packingSlips.render(work);
    if (pdf === null) throw benchSlipNotAvailable(workId);

    try {
      await this.verification.markSlipPrinted(work.id, new Date());
    } catch (error) {
      this.logger.warn(
        `bench_slip_print_stamp_failed workId=${workId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="packing-slip-${work.id}.pdf"`);
    return new StreamableFile(pdf);
  }

  @Get('work/:workId/documents/receipt')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: "Open or print this parcel's fiscal receipt",
    description:
      "The artefact of the parcel's own order's REGISTERED receipt, chosen the way the documents " +
      'read above reports it: a file first, then a link. A file is streamed; a link is returned as ' +
      'JSON `{ url }` (not a redirect) so a client fetching with a token can render a plain link. ' +
      'It creates nothing and registers nothing: the receipt was registered away from this bench.',
  })
  @ApiProduces('application/json', 'application/pdf')
  @ApiResponse({ status: 200, type: BenchReceiptLinkResponseDto, description: 'A link artefact' })
  @ApiResponse({
    status: 404,
    description:
      'No such parcel, its order has no registered receipt, or the receipt produced nothing to hand over',
  })
  async downloadReceipt(
    @Param('workId') workId: string,
    @Res({ passthrough: true }) res: Response
  ): Promise<StreamableFile | BenchReceiptLinkResponseDto> {
    const work = await this.resolveWork(workId);
    // Through the work's own order only: no registration id is taken, so this
    // cannot be walked to another order's receipt.
    const artefact = await this.salesDocuments.getReceiptHandoverArtefact(work.orderId);
    if (artefact === null) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'BENCH_RECEIPT_NOT_FOUND',
        'No receipt to open for this parcel',
        { workId }
      );
    }

    if (artefact.medium === 'link') {
      return { url: artefact.content };
    }

    // `selectHandoverArtefact` only ever yields `document` or `link`, and a
    // `document` payload is base64 by the artefact contract.
    const contentType = artefact.contentType ?? 'application/octet-stream';
    this.setProviderDocumentHeaders(res, contentType, `receipt-${work.orderId}`);
    return new StreamableFile(Buffer.from(artefact.content, 'base64'));
  }

  @Get('work/:workId/documents/label')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: "Print this parcel's label",
    description:
      "The label document for the shipment linked to this work — the ONLY route that stamps " +
      '`FulfillmentWork.labelPrintedAt`, and it does so because it is the only place a print can ' +
      'be attributed to this parcel. `GET /shipments/:id/label` still serves the same bytes for ' +
      'any caller with a shipment id, but no longer marks anything printed. 404 when the parcel ' +
      "has no label — the same reading the documents read above already gives that box's label " +
      'state.',
  })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'Label document bytes (Content-Type per provider)' })
  @ApiResponse({ status: 404, description: 'No such parcel at this bench, or no label for it' })
  @ApiResponse({
    status: 409,
    description:
      'The label could not be retrieved from the shipping provider. One neutral refusal, because ' +
      "the provider's own words must not reach a packer.",
  })
  async downloadLabel(
    @Param('workId') workId: string,
    @Res({ passthrough: true }) res: Response
  ): Promise<StreamableFile> {
    const { work, document } = await this.readLabel(workId);

    // Stamped AFTER the bytes are already in hand, in its OWN try/catch
    // (pack-bench completion, see the module header): the print already
    // succeeded, so a failed stamp must serve the exact same 200 a
    // successful one would.
    try {
      await this.verification.markLabelPrinted(work.id, new Date());
    } catch (error) {
      this.logger.warn(
        `bench_label_print_stamp_failed workId=${workId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }

    const ext = extensionForContentType(document.contentType);
    res.setHeader('Content-Type', document.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="ol-shipment-label-${workId}.${ext}"`);
    return new StreamableFile(Buffer.from(document.body));
  }

  @Get('work/:workId/documents/label/preview')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: "Show this parcel's label without printing it",
    description:
      'The same bytes as the print route, served inline, and it never stamps ' +
      '`FulfillmentWork.labelPrintedAt`: looking at a label is not printing it, and a stamp here ' +
      'would silence the prompt that warns a box is about to close with no printed label. Same ' +
      'work resolution and the same readiness check as the print route.',
  })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'Label document bytes; inline for PDF, PNG and JPEG, attachment otherwise' })
  @ApiResponse({ status: 404, description: 'No such parcel at this bench, or no label for it' })
  @ApiResponse({
    status: 409,
    description: 'The label could not be retrieved from the shipping provider.',
  })
  async previewLabel(
    @Param('workId') workId: string,
    @Res({ passthrough: true }) res: Response
  ): Promise<StreamableFile> {
    const { document } = await this.readLabel(workId);
    const ext = extensionForContentType(document.contentType);
    // A carrier-declared type outside the inline-safe list (text/html, image/svg+xml)
    // must not render on our origin on a route a packer can reach.
    this.setProviderDocumentHeaders(res, document.contentType, `ol-shipment-label-${workId}.${ext}`);
    return new StreamableFile(Buffer.from(document.body));
  }

  /**
   * The label bytes for the shipment linked to this work, shared by the print
   * route and the preview so the two can never disagree about readiness or about
   * what a failed fetch is called. Deliberately stamps nothing: marking a print
   * is the print route's own act.
   */
  private async readLabel(
    workId: string
  ): Promise<{
    work: FulfillmentWorkView;
    document: Awaited<ReturnType<IShipmentLabelService['fetchLabel']>>;
  }> {
    const work = await this.resolveWork(workId);
    // `canSeeCarrierText: false` — this route only needs the label's
    // `shipmentId`, never the carrier's own rejection prose.
    const view = await this.documents.getDocuments(work, false);
    if (view.label.state !== 'ready') {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'BENCH_LABEL_NOT_READY',
        'No label for this parcel',
        {
          workId,
        }
      );
    }

    try {
      const document = await this.labelDocuments.fetchLabel(view.label.shipmentId);
      return { work, document };
    } catch (error) {
      this.logger.warn(
        `bench_label_fetch_failed workId=${workId} shipmentId=${view.label.shipmentId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'BENCH_LABEL_UNAVAILABLE',
        'This label could not be retrieved from the carrier.',
        { workId }
      );
    }
  }

  @Get('unlabelled-parcels')
  @Roles('admin', 'operator', 'packer', 'viewer')
  @ApiOperation({
    summary: 'Finished boxes with no label on them',
    description:
      'Packed and unlabelled — a real state, surfaced to the bench that packed the box AND to ' +
      'whoever runs dispatch, from ONE read so the two can never disagree about a box on a ' +
      'floor. Scoped to this installation’s own packing executor, bounded, and reporting whether ' +
      'it truncated. Carries no carrier prose, because two audiences read it and only one may see ' +
      'that text.',
  })
  @ApiResponse({ status: 200, type: BenchUnlabelledParcelListResponseDto })
  async listUnlabelled(
    @CurrentUser() user: AuthenticatedUser,
    @Query() { salesSpaceId }: BenchWorkFilterDto = {}
  ): Promise<BenchUnlabelledParcelListResponseDto> {
    return this.toUnlabelledDto(await this.documents.listUnlabelled(user.id, salesSpaceId));
  }

  /**
   * The parcel, scoped exactly as the parcel read scopes it.
   *
   * Routed through `IBenchParcelService` rather than re-asking the worklist, so
   * "may this session see this parcel" has ONE answer — the same shared
   * eligibility rule story D2 requires, applied to the paperwork as well as to
   * the box.
   */
  private async resolveWork(workId: string): Promise<FulfillmentWorkView> {
    try {
      return await this.parcels.getWorkForDocuments(workId);
    } catch (error) {
      if (
        error instanceof FulfillmentWorkNotFoundError ||
        error instanceof BenchParcelNotAtThisBenchError
      ) {
        throw benchParcelNotFound();
      }
      throw error;
    }
  }

  /**
   * Headers for a document whose Content-Type a provider declared: `inline`
   * only for an {@link INLINE_SAFE_CONTENT_TYPES} type, `attachment` otherwise.
   * The type is compared stripped of parameters and lowercased, so a
   * legitimate `application/pdf; charset=binary` still opens inline.
   */
  private setProviderDocumentHeaders(res: Response, contentType: string, filename: string): void {
    const normalized = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    const disposition = INLINE_SAFE_CONTENT_TYPES.has(normalized) ? 'inline' : 'attachment';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
  }

  /**
   * May this caller see the carrier's own words?
   *
   * The identical predicate `ShipmentController` applies, and it must stay
   * identical: the raw rejection text may embed address fragments, and a
   * `packer` holds no permissions at all. Fail closed for an unrecognised role
   * — `user.role` arrives verbatim off the JWT with no membership check, so an
   * unknown value indexes to `undefined`.
   */
  private hasShipmentsWrite(user: AuthenticatedUser | undefined): boolean {
    const permissions = user ? ROLE_PERMISSIONS[user.role] : undefined;
    return permissions?.includes('shipments:write') ?? false;
  }

  private toDto(view: BenchDocumentsView): BenchDocumentsResponseDto {
    const invoice = view.invoice;
    const document = view.document;
    const label = view.label;
    // Field by field, never a spread, and the union arms are flattened into one
    // nullable shape so a client reads an explicit `null` rather than an absent
    // key — #939's rule, which is why every field below is always present.
    return {
      workId: view.workId,
      slip: { state: view.slip.state },
      invoice: {
        state: invoice.state,
        invoiceId: invoice.state === 'missing' ? null : invoice.invoiceId,
        documentNumber: invoice.state === 'missing' ? null : invoice.documentNumber,
        issuedAt: invoice.state === 'missing' ? null : invoice.issuedAt,
        verificationUrl: invoice.state === 'link' ? invoice.verificationUrl : null,
        blockReason: invoice.state === 'missing' ? invoice.blockReason : null,
        unresolvedReason: invoice.state === 'missing' ? invoice.unresolvedReason : null,
      },
      document:
        document === null
          ? null
          : {
              kind: document.kind,
              recordId: document.recordId,
              connectionId: document.connectionId,
              platformType: document.platformType,
              connectionName: document.connectionName,
              status: document.status,
              failureMode: document.failureMode,
              documentNumber:
                document.kind === 'fiscal-receipt'
                  ? document.documentReference
                  : document.documentNumber,
              clearanceReference:
                document.kind === 'invoice' ? document.clearanceReference : null,
              regulatoryStatus: document.kind === 'invoice' ? document.regulatoryStatus : null,
              completedAt: document.completedAt,
              printable: document.kind === 'invoice' ? document.printable : false,
              verificationUrl: document.kind === 'invoice' ? document.verificationUrl : null,
              // Field by field: the summary carries no payload, and a spread
              // would inherit one the day the summary type grows it.
              artefacts:
                document.kind === 'fiscal-receipt' && document.artefacts !== null
                  ? document.artefacts.map((artefact) => ({
                      medium: artefact.medium,
                      disposition: artefact.disposition,
                      label: artefact.label,
                      contentType: artefact.contentType,
                    }))
                  : null,
            },
      documentKind: view.noDocument?.documentKind ?? null,
      blockReason: view.noDocument?.blockReason ?? null,
      unresolvedReason: view.noDocument?.unresolvedReason ?? null,
      label: {
        state: label.state,
        shipmentId: label.state === 'none' || label.state === 'pending' ? null : label.shipmentId,
        carrier: label.state === 'none' || label.state === 'voided' ? null : label.carrier,
        carrierConnectionId:
          label.state === 'none' || label.state === 'voided' ? null : (label.carrierConnectionId ?? null),
        carrierPlatformType:
          label.state === 'none' || label.state === 'voided' ? null : (label.carrierPlatformType ?? null),
        trackingNumber:
          label.state === 'ready' || label.state === 'voided' ? label.trackingNumber : null,
        phase: label.state === 'pending' ? label.phase : null,
        voidState: label.state === 'voided' ? label.voidState : null,
        parcel: label.state === 'ready' ? label.parcel : null,
        parcelTemplates: label.state === 'ready' ? [...label.parcelTemplates] : [],
        providerCode: label.state === 'unavailable' ? label.providerCode : null,
        carrierMessage: label.state === 'unavailable' ? label.carrierMessage : null,
        carrierMessageRedacted:
          label.state === 'unavailable' ? label.carrierMessageRedacted : false,
        pickupPoint:
          label.state === 'ready' || label.state === 'unavailable' || label.state === 'pending'
            ? (label.pickupPoint ?? null)
            : null,
        failedAt: label.state === 'unavailable' ? label.failedAt : null,
      },
    };
  }

  private toUnlabelledDto(
    view: BenchUnlabelledParcelListView
  ): BenchUnlabelledParcelListResponseDto {
    return {
      parcels: view.parcels.map((parcel) => ({
        workId: parcel.workId,
        orderReference: parcel.orderReference,
        parcelIndex: parcel.parcelIndex,
        parcelTotal: parcel.parcelTotal,
        closedAt: parcel.closedAt,
        carrier: parcel.carrier,
        providerCode: parcel.providerCode,
      })),
      total: view.total,
      truncated: view.truncated,
    };
  }
}
