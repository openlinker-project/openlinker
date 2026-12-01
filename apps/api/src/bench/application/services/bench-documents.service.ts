/**
 * Bench Documents Service (#2418, `W3b-5`, spec § 2.6)
 *
 * What goes INSIDE the box, what goes ON it, and which finished boxes cannot go
 * out at all. Implements {@link IBenchDocumentsService}.
 *
 * ## The bench PRINTS; it never ISSUES (story F1)
 *
 * Nothing here reaches `IInvoiceService.issueInvoice`, any fiscalization write,
 * or any sales-document trigger. Trigger models are
 * `manual | auto-on-paid | auto-on-shipped | batched` — there is no "on packed",
 * and this wave adds none, because packing is not a fiscal event. An operation
 * that puts an invoice in the box configures `auto-on-paid`, and the document
 * exists long before the tote reaches a bench.
 * `bench-never-issues.spec.ts` asserts the absence by grep, the shape
 * `libs/core/src/returns/__tests__/proposal-never-issues.spec.ts` established.
 *
 * ## This is the replacement for the invoicing register
 *
 * #2413 closed `InvoicingController` to `packer`, which left the bench unable to
 * print the invoice it is supposed to put in the box. It reaches the document
 * **through the work** instead: there is no `invoiceId` parameter anywhere here,
 * so the route cannot be walked to enumerate anybody else's documents.
 *
 * ## A missing document does not block packing (story F2, decision D17)
 *
 * This read runs AFTER the box has shut, and no verification path consults it.
 * A tax-rate gap is an office problem the packer cannot fix; refusing to pack
 * piles boxes at a bench while somebody hunts for an admin, and the order still
 * needs shipping. So the surface names the reason — in #2100's own vocabulary,
 * not a second one — and gets out of the way.
 *
 * @module apps/api/src/bench/application/services
 * @implements {IBenchDocumentsService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FULFILLMENT_WORKLIST_MAX_LIMIT,
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  type FulfillmentWorkView,
  type IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import {
  INVOICE_SERVICE_TOKEN,
  isRegulatoryDocumentReader,
  isRegulatoryVerificationLinkReader,
  supportsRegulatoryDocumentKind,
  type IInvoiceService,
  type InvoiceRecord,
  type InvoicingPort,
} from '@openlinker/core/invoicing';
import { readAutoDispatchConfig } from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN, IIntegrationsService } from '@openlinker/core/integrations';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  IOrderRecordService,
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
  type ISalesDocumentViewService,
} from '@openlinker/core/orders';
import {
  SHIPMENT_QUERY_SERVICE_TOKEN,
  type IShipmentQueryService,
  type Shipment,
} from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';

import { readOrderReference } from '../bench-order-facts';
import {
  BENCH_WORK_REQUEST_STATUSES,
  BENCH_WORK_STATUSES,
} from '../bench-work-eligibility';
import type { IBenchDocumentsService } from '../interfaces/bench-documents.service.interface';
import type {
  BenchDocumentsView,
  BenchInvoiceView,
  BenchLabelView,
  BenchNoSalesDocumentView,
  BenchSalesDocumentView,
  InvoicePrintability,
  BenchUnlabelledParcelListView,
  BenchUnlabelledParcelView,
} from '../types/bench-parcel.types';
import { BenchExecutorResolver } from './bench-executor.resolver';
import { BenchRouteResolver } from './bench-route.resolver';
import { readBenchLabel } from '../bench-label-shipment';

/**
 * The most finished-and-unlabelled parcels this read will report.
 *
 * Bounded for the reason the work list is: at 1000 orders a day an unbounded
 * read is a page that gets slower every week, and a silently truncated one is a
 * box nobody looks for. `total` is reported alongside so the surface can say it
 * is showing part of the set.
 */
/** The route kinds that buy a label through OpenLinker; `omp_fulfilled` is the shop shipping it. */
const LABEL_BUYING_KINDS: readonly string[] = ['ol_managed_carrier', 'source_brokered'];

export const BENCH_UNLABELLED_HARD_CAP = FULFILLMENT_WORKLIST_MAX_LIMIT;

/**
 * The sizes a locker or pickup-point shipment can be bought in. Mirrors the
 * list the order page's label form offers; a courier shipment is described by
 * dimensions and a weight instead, so it has none.
 */
const POINT_PARCEL_TEMPLATES: readonly string[] = ['small', 'medium', 'large'];

function parcelTemplatesFor(shipment: Shipment): readonly string[] {
  return shipment.shippingMethod === 'paczkomat' || shipment.shippingMethod === 'pickup'
    ? POINT_PARCEL_TEMPLATES
    : [];
}

@Injectable()
export class BenchDocumentsService implements IBenchDocumentsService {
  private readonly logger = new Logger(BenchDocumentsService.name);

  constructor(
    private readonly executors: BenchExecutorResolver,
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService,
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoices: IInvoiceService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipments: IShipmentQueryService,
    @Inject(SALES_DOCUMENT_VIEW_SERVICE_TOKEN)
    private readonly salesDocuments: ISalesDocumentViewService,
    private readonly routes: BenchRouteResolver
  ) {}

  async getDocuments(work: FulfillmentWorkView, canSeeCarrierText: boolean): Promise<BenchDocumentsView> {
    const [invoice, salesDocument, label, [order]] = await Promise.all([
      this.describeInvoice(work.orderId),
      this.describeSalesDocument(work.orderId),
      this.describeLabel(work, canSeeCarrierText),
      this.orders.findByIds([work.orderId]),
    ]);
    return {
      workId: work.id,
      invoice,
      ...salesDocument,
      label,
      slip: { state: order?.isGiftOrder === true ? 'ready' : 'none' },
    };
  }

  /**
   * The order's sales document, of either kind and in any status (#3646).
   *
   * Read from the per-order projection the `/orders` row and the order panel
   * read (ADR-065), so the three surfaces cannot name different documents. The
   * block reason is reported ONLY when no document of any kind exists: once one
   * does, a persisted reason is left over from before it, and printing it beside
   * the document would contradict it.
   */
  private async describeSalesDocument(
    orderId: string
  ): Promise<{ document: BenchSalesDocumentView | null; noDocument: BenchNoSalesDocumentView | null }> {
    const view = (await this.salesDocuments.getForOrders([orderId])).get(orderId);
    const document = view?.document ?? null;

    if (document === null) {
      return {
        document: null,
        noDocument: {
          documentKind: view?.documentKind ?? null,
          blockReason: view?.blockReason ?? null,
          unresolvedReason: view?.unresolvedReason ?? null,
        },
      };
    }

    if (document.kind === 'invoice') {
      // The projection carries no document bytes, so the record is read only
      // when it could possibly be printable or linkable.
      const record =
        document.status === 'issued'
          ? await this.invoices.getInvoiceById(document.identity.recordId)
          : null;
      const { printable, verificationUrl } =
        record === null
          ? { printable: false, verificationUrl: null }
          : await this.assessPrintability(record);
      return {
        document: {
          kind: 'invoice',
          recordId: document.identity.recordId,
          connectionId: document.identity.connectionId,
          platformType: document.identity.providerType,
          connectionName: await this.resolveConnectionName(document.identity.connectionId),
          status: document.status,
          failureMode: document.failureMode,
          documentNumber: document.identity.documentNumber,
          clearanceReference: document.clearanceReference,
          regulatoryStatus: document.regulatoryStatus,
          completedAt: document.identity.completedAt,
          printable,
          verificationUrl,
        },
        noDocument: null,
      };
    }

    return {
      document: {
        kind: 'fiscal-receipt',
        recordId: document.identity.recordId,
        connectionId: document.identity.connectionId,
        platformType: await this.resolvePlatformType(document.identity.connectionId),
        connectionName: await this.resolveConnectionName(document.identity.connectionId),
        status: document.status,
        failureMode: document.failureMode,
        documentReference: document.identity.documentNumber,
        completedAt: document.identity.completedAt,
        artefacts: document.artefacts,
      },
      noDocument: null,
    };
  }

  /**
   * The connection's `platformType`, for picking a per-integration presentation.
   *
   * A metadata-only lookup. An unresolvable connection (disabled, deleted)
   * degrades to `null` and the surface uses its neutral default - a
   * presentation hint must never blank the rest of the documents read.
   */
  private async resolvePlatformType(connectionId: string): Promise<string | null> {
    try {
      const { connection } = await this.integrations.getAdapter(connectionId);
      return connection.platformType;
    } catch (error) {
      this.logger.warn(
        `Could not resolve connection ${connectionId} for the bench receipt; using the neutral ` +
          `presentation: ${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }
  }

  /**
   * The operator's own name for the connection, so a packer (who cannot read `GET /connections`)
   * sees the same chip face the office does. `null` when it cannot be read: a hint, never a blocker.
   */
  private async resolveConnectionName(connectionId: string): Promise<string | null> {
    try {
      const { connection } = await this.integrations.getAdapter(connectionId);
      return connection.name;
    } catch {
      return null;
    }
  }

  /**
   * The invoice, and whether the bench can actually print it.
   *
   * @deprecated since #3646 - the legacy `invoice` slot, kept verbatim for a
   * frontend that predates `document`. {@link describeSalesDocument} is the read.
   *
   * `ready` means issued AND printable, deliberately: the machine-readable
   * source document is XML, and a `rendered` document exists only when the
   * provider produces one server-side. Answering "ready to print" and then 409ing
   * the press is exactly the silent failure story F2 exists to remove, so the
   * printability test here MIRRORS the register route's own conditions rather
   * than approximating them — reported and printable are one decision.
   */
  private async describeInvoice(orderId: string): Promise<BenchInvoiceView> {
    const record = await this.invoices.getLatestIssuedInvoiceForOrder(orderId);

    if (record === null) {
      // Nothing was issued. The reason — if anything recorded one — is #2100's,
      // read off the order rather than re-derived, because re-deriving it here
      // would be a second answer to a question that already has one.
      const order = (await this.orders.findByIds([orderId]))[0];
      return {
        state: 'missing',
        blockReason: order?.salesDocumentBlockReason ?? null,
        unresolvedReason: order?.salesDocumentUnresolvedReason ?? null,
      };
    }

    const { printable, verificationUrl } = await this.assessPrintability(record);
    const identity = {
      invoiceId: record.id,
      documentNumber: record.documentNumber ?? null,
      issuedAt: record.issuedAt?.toISOString() ?? null,
    };
    if (printable) return { state: 'ready', ...identity };
    if (verificationUrl !== null) return { state: 'link', verificationUrl, ...identity };
    return { state: 'issued-not-printable', ...identity };
  }

  /**
   * Can this invoice's provider hand us something a packer can fold into a box?
   *
   * The two conditions the register's own download route applies to `rendered`:
   * the clearance is `accepted`, and the adapter narrows to
   * `RegulatoryDocumentReader`. A provider that cannot be resolved at all
   * degrades to "not printable" rather than failing the read — a disabled
   * invoicing connection must not blank the label half of this surface too.
   */
  private async assessPrintability(record: InvoiceRecord): Promise<InvoicePrintability> {
    const notPrintable: InvoicePrintability = { printable: false, verificationUrl: null };
    if (record.regulatoryStatus !== 'accepted') return notPrintable;
    try {
      const adapter = await this.integrations.getCapabilityAdapter<InvoicingPort>(
        record.connectionId,
        'Invoicing'
      );
      // The SAME question the print route asks, including the kind it asks for
      // (#3648): implementing the reader is not enough, since a provider that
      // only has a confirmation document (KSeF's UPO) would be reported ready
      // and then refused on the press.
      if (isRegulatoryDocumentReader(adapter) && supportsRegulatoryDocumentKind(adapter, 'rendered')) {
        return { printable: true, verificationUrl: null };
      }
      // Nothing to render, but the authority may give the document a public link
      // a person can print from. Neutral URL only - its format is the adapter's.
      if (isRegulatoryVerificationLinkReader(adapter)) {
        const link = await adapter.getVerificationLink(record);
        return { printable: false, verificationUrl: link?.url ?? null };
      }
      return notPrintable;
    } catch (error) {
      this.logger.warn(
        `Could not resolve the invoicing adapter for connection ${record.connectionId}; reporting the ` +
          `invoice as not printable at the bench: ${error instanceof Error ? error.message : String(error)}`
      );
      return notPrintable;
    }
  }

  /**
   * The label, in the three states the bench can be in (stories F3, F4).
   *
   * Read from the shipment linked to THIS work (#2402), never from the order:
   * a split order has one shipment per parcel, and answering with the order's
   * would put another box's tracking number on this one's screen.
   */
  private async describeLabel(
    work: FulfillmentWorkView,
    canSeeCarrierText: boolean
  ): Promise<BenchLabelView> {
    const byWork = await this.shipments.findByFulfillmentWorkIds([work.id], 'outbound');
    const shipments = byWork.get(work.id) ?? [];
    if (shipments.length === 0) {
      return (await this.isAwaitingPurchase(work))
        ? { state: 'pending', phase: 'awaiting-purchase', carrier: null }
        : { state: 'none' };
    }

    const reading = readBenchLabel(shipments);
    switch (reading.kind) {
      case 'none':
        return { state: 'none' };
      case 'ready':
        return {
          state: 'ready',
          shipmentId: reading.shipment.id,
          carrier: reading.shipment.carrier,
          ...(await this.carrierConnection(reading.shipment.connectionId)),
          trackingNumber: reading.shipment.trackingNumber,
          parcel: reading.shipment.parcel,
          parcelTemplates: parcelTemplatesFor(reading.shipment),
        };
      case 'purchasing':
        return {
          state: 'pending',
          phase: 'purchasing',
          carrier: reading.shipment.carrier,
          ...(await this.carrierConnection(reading.shipment.connectionId)),
        };
      case 'voided':
        return {
          state: 'voided',
          voidState: reading.voidState,
          shipmentId: reading.shipment.id,
          trackingNumber: reading.shipment.trackingNumber,
        };
      case 'failed': {
        const latest = reading.shipment;
        return {
          state: 'unavailable',
          shipmentId: latest.id,
          carrier: latest.carrier,
          ...(await this.carrierConnection(latest.connectionId)),
          providerCode: latest.providerCode,
          // Gated exactly as `ShipmentResponseDto` gates it: the raw carrier
          // rejection text may embed address fragments, and a `packer` holds no
          // permissions at all. `providerCode` above is a short discriminator and
          // is never redacted - the same distinction that DTO already draws.
          carrierMessage: canSeeCarrierText ? latest.errorMessage : null,
          // So the surface can say "hidden from your role" rather than "the
          // carrier gave no reason", which for a packer would otherwise be false
          // whenever a reason exists.
          carrierMessageRedacted: !canSeeCarrierText && latest.errorMessage !== null,
          failedAt: latest.failedAt?.toISOString() ?? null,
        };
      }
    }
  }

  /**
   * The carrier connection behind a label, for the chip's dot (#4340). The id
   * and platform type are not secret; a failed read yields nulls so the chip
   * falls back to a plain name instead of failing the documents read.
   */
  private async carrierConnection(
    connectionId: string
  ): Promise<{ carrierConnectionId: string | null; carrierPlatformType: string | null }> {
    try {
      const { connection } = await this.integrations.getAdapter(connectionId);
      return { carrierConnectionId: connectionId, carrierPlatformType: connection.platformType };
    } catch {
      return { carrierConnectionId: null, carrierPlatformType: null };
    }
  }

  /**
   * No shipment yet, but auto-dispatch (#3340) will buy one: the connection that
   * holds the work opted in, and the route resolves to a carrier that is
   * switched on. Anything else is the ordinary "dispatch prints it" state, so a
   * failed read answers `false` rather than promising a label.
   */
  private async isAwaitingPurchase(work: FulfillmentWorkView): Promise<boolean> {
    if (work.assignedConnectionId === null) return false;
    try {
      const { connection } = await this.integrations.getAdapter(work.assignedConnectionId);
      if (!readAutoDispatchConfig(connection.config).enabled) return false;
      const [order] = await this.orders.findByIds([work.orderId]);
      if (order === undefined) return false;
      const route = await this.routes.resolve({
        sourceConnectionId: order.sourceConnectionId,
        sourceDeliveryMethodId: order.sourceDeliveryMethodId ?? null,
        methodLabel: order.sourceDeliveryMethodName ?? null,
      });
      return (
        route !== null &&
        route.processorAvailable &&
        LABEL_BUYING_KINDS.includes(route.processorKind)
      );
    } catch (error) {
      this.logger.warn(
        `Could not tell whether auto-dispatch will buy the label for work ${work.id}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return false;
    }
  }

  async listUnlabelled(): Promise<BenchUnlabelledParcelListView> {
    const executors = await this.executors.listPackingExecutors();
    if (executors.length === 0) return { parcels: [], total: 0, truncated: false };

    // Scoped to this bench's own executor, closed, and bounded — the same three
    // properties the work list has, for the same reasons.
    //
    // `status` is the shared selection half of the D2 rule (#2905 review). Its
    // omission made this a THIRD spelling of "is this a bench parcel": the list
    // filters on `BENCH_WORK_STATUSES` and the open path applies the same set
    // through `isBenchWorkSelectable`, so a work at `closed` or `incomplete`
    // was listed here and then 404'd on click — D2's disagreement exactly, and
    // the omission the single-rule spec now fails the build on.
    //
    // The DISPATCH half of this read's audience was weighed and not served
    // differently (#2905 second review). A closed-but-unlabelled box whose work
    // has since reached `closed` or `incomplete` drops out here, and this is the
    // only surface that lists such boxes — so for that one combination the two
    // audiences would want different answers. It is believed unreachable
    // through the product: a work is terminalised by its own execution path,
    // which does not run for a parcel nothing was ever bought for, and the
    // int-spec covering the exclusion has to construct the state with raw SQL
    // rather than by driving the surfaces. Splitting the filter by caller role
    // would reinstate the second spelling of "is this a bench parcel" that the
    // `status` line above exists to remove, for a state nobody can produce.
    //
    // Revisit if a terminal-state unlabelled box ever becomes reachable — a
    // sweep that terminalises stale work, or a cancellation path that closes a
    // work while a packed box still sits on the floor. The fix then is a
    // dispatch-scoped read with its own status set, NOT a widening of this one:
    // the bench must keep seeing exactly what it may open.
    const page = await this.worklist.list({
      assignedConnectionId: executors.map((executor) => executor.id),
      status: BENCH_WORK_STATUSES,
      requestStatus: BENCH_WORK_REQUEST_STATUSES,
      parcelClosed: true,
      orderBy: 'createdAt_ASC',
      limit: BENCH_UNLABELLED_HARD_CAP,
    });

    if (page.works.length === 0) return { parcels: [], total: 0, truncated: false };

    const workIds = page.works.map((work) => work.id);
    const orderIds = [...new Set(page.works.map((work) => work.orderId))];
    // Both batched across the whole page, never per row — the #2083 rule.
    const [shipmentsByWork, orders, siblings] = await Promise.all([
      this.shipments.findByFulfillmentWorkIds(workIds, 'outbound'),
      this.orders.findByIds(orderIds),
      this.worklist.listSiblingWorkIds(orderIds),
    ]);
    const orderById = new Map(orders.map((order) => [order.internalOrderId, order]));

    const parcels: BenchUnlabelledParcelView[] = [];
    for (const work of page.works) {
      const shipments = shipmentsByWork.get(work.id) ?? [];
      // A parcel with a label is not this list's business. A parcel with NO
      // shipment at all is: a closed box nothing has been bought for is exactly
      // as stuck as one whose carrier refused, and hiding it would leave it on
      // a floor with nobody looking for it.
      // The same reading the label card uses, so a box whose label was voided
      // and not replaced is listed here instead of passing for labelled.
      const reading = readBenchLabel(shipments);
      if (reading.kind === 'ready' || reading.kind === 'purchasing') continue;
      const latest = reading.kind === 'none' ? undefined : reading.shipment;
      const parcelIds = siblings.get(work.orderId) ?? [work.id];
      const index = parcelIds.indexOf(work.id);

      parcels.push({
        workId: work.id,
        orderReference: readOrderReference(orderById.get(work.orderId)) ?? work.orderId,
        parcelIndex: index >= 0 ? index + 1 : 1,
        parcelTotal: parcelIds.length > 0 ? parcelIds.length : 1,
        closedAt: work.parcelClosedAt?.toISOString() ?? null,
        carrier: latest?.carrier ?? null,
        // The code, never the prose: this list is read by a packer AND by
        // whoever runs dispatch, and only one of them may see carrier text.
        providerCode: latest?.providerCode ?? null,
      });
    }

    // `total` counts the unlabelled parcels this read FOUND, not the closed
    // parcels the query matched — a count including labelled boxes would tell
    // an operator there is work waiting that is not.
    return {
      parcels,
      total: parcels.length,
      truncated: page.works.length >= BENCH_UNLABELLED_HARD_CAP,
    };
  }
}
