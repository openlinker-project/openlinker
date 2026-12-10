/**
 * Order Unmatched Lines Service (#4461)
 *
 * Lists the lines of an `awaiting_mapping` order that resolve to no catalogue
 * product, and runs the two ways out: match the offer to a product, or process
 * the line without one (undoable until a sales document exists).
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderUnmatchedLinesService}
 * @see {@link IOrderUnmatchedLinesService} for the contract
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  IIdentifierMappingService,
  MappingAlreadyExistsError,
} from '@openlinker/core/identifier-mapping';
import { IProductsService, PRODUCTS_SERVICE_TOKEN } from '@openlinker/core/products';
import { IInvoiceService, INVOICE_SERVICE_TOKEN } from '@openlinker/core/invoicing';
import {
  FISCAL_REGISTRATION_SERVICE_TOKEN,
  IFiscalRegistrationService,
} from '@openlinker/core/fiscalization';
import { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import { UnmatchedLineAcceptanceRepositoryPort } from '../../domain/ports/unmatched-line-acceptance-repository.port';
import type {
  UnmatchedLineAcceptance,
  UnmatchedOrderLine,
} from '../../domain/types/unmatched-line-acceptance.types';
import { resolveNetSalesTaxRate } from '../../domain/types/net-sales-tax-rate.types';
import { UnmatchedLineWriteRefusedError } from '../../domain/exceptions/unmatched-line.exceptions';
import type { IncomingOrderItemRef } from '../../domain/types/incoming-order.types';
import { IOrderItemRefResolverService } from '../interfaces/order-item-ref-resolver.service.interface';
import { IOrderProvisioningResumeService } from '../interfaces/order-provisioning-resume.service.interface';
import type {
  AcceptUnmatchedLinesInput,
  IOrderUnmatchedLinesService,
  MatchUnmatchedOfferInput,
  MatchUnmatchedOfferResult,
  UnmatchedLinesResumeResult,
} from '../interfaces/order-unmatched-lines.service.interface';
import {
  ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  ORDER_RECORD_REPOSITORY_TOKEN,
  UNMATCHED_LINE_ACCEPTANCE_REPOSITORY_TOKEN,
} from '../../orders.tokens';
import type { OrderRecord } from '../../domain/entities/order-record.entity';

/** One raw line of the persisted snapshot, as far as this service reads it. */
interface RawLine {
  readonly id: string;
  readonly name: string | null;
  readonly sku: string | null;
  readonly quantity: number;
  readonly taxRate: string | null;
  readonly productRef: IncomingOrderItemRef | null;
}

@Injectable()
export class OrderUnmatchedLinesService implements IOrderUnmatchedLinesService {
  private readonly logger = new Logger(OrderUnmatchedLinesService.name);

  constructor(
    @Inject(ORDER_RECORD_REPOSITORY_TOKEN)
    private readonly orderRecords: OrderRecordRepositoryPort,
    @Inject(UNMATCHED_LINE_ACCEPTANCE_REPOSITORY_TOKEN)
    private readonly acceptances: UnmatchedLineAcceptanceRepositoryPort,
    @Inject(ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN)
    private readonly refResolver: IOrderItemRefResolverService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly resumeService: IOrderProvisioningResumeService,
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoices: IInvoiceService,
    @Inject(FISCAL_REGISTRATION_SERVICE_TOKEN)
    private readonly fiscalRegistrations: IFiscalRegistrationService
  ) {}

  async listUnmatchedLines(internalOrderId: string): Promise<UnmatchedOrderLine[]> {
    const order = await this.orderRecords.findById(internalOrderId);
    if (!order || order.recordStatus !== 'awaiting_mapping') return [];
    return this.unmatchedLinesOf(order);
  }

  listAcceptances(internalOrderId: string): Promise<UnmatchedLineAcceptance[]> {
    return this.acceptances.findByOrderId(internalOrderId);
  }

  async matchOffer(input: MatchUnmatchedOfferInput): Promise<MatchUnmatchedOfferResult> {
    const order = await this.requireAwaitingOrder(input.internalOrderId);
    const line = await this.requireUnmatchedLine(order, input.lineId);
    if (line.externalOfferId === null) {
      throw new UnmatchedLineWriteRefusedError(
        'line-has-no-offer',
        `Line ${line.lineId} references no offer; only an offer can be matched`,
        line.lineId
      );
    }
    const variant = await this.products.getVariant(input.variantId);
    if (!variant || variant.isStale) {
      throw new UnmatchedLineWriteRefusedError(
        'variant-not-found',
        `Variant ${input.variantId} does not exist`,
        line.lineId
      );
    }
    try {
      await this.identifierMapping.createMapping(
        CORE_ENTITY_TYPE.Offer,
        line.externalOfferId,
        order.sourceConnectionId,
        variant.id
      );
    } catch (error) {
      // A concurrent match to the SAME variant is the outcome the operator asked for.
      if (!(error instanceof MappingAlreadyExistsError) || error.existingInternalId !== variant.id) {
        if (error instanceof MappingAlreadyExistsError) {
          throw new UnmatchedLineWriteRefusedError(
            'offer-already-matched',
            `Offer ${line.externalOfferId} is already matched to another product`,
            line.lineId
          );
        }
        throw error;
      }
    }

    const resume = await this.resumeService.resume(order.internalOrderId);
    const others = await this.resumeService.resumeOrdersAwaitingOffer({
      connectionId: order.sourceConnectionId,
      externalOfferId: line.externalOfferId,
      excludeOrderId: order.internalOrderId,
    });
    return { resume, otherOrdersEnqueued: others.enqueued };
  }

  async acceptLines(input: AcceptUnmatchedLinesInput): Promise<UnmatchedLinesResumeResult> {
    const order = await this.requireAwaitingOrder(input.internalOrderId);
    const unmatched = new Map((await this.unmatchedLinesOf(order)).map((l) => [l.lineId, l]));
    const acceptedAt = new Date();
    // One row per line: a repeated id in one upsert makes Postgres refuse the whole
    // statement ("cannot affect row a second time"). The last entry wins.
    const requestedLines = [...new Map(input.lines.map((l) => [l.lineId, l])).values()];
    const rows: UnmatchedLineAcceptance[] = requestedLines.map((requested) => {
      const line = unmatched.get(requested.lineId);
      if (!line) {
        throw new UnmatchedLineWriteRefusedError(
          'line-not-unmatched',
          `Line ${requested.lineId} is not an unmatched line of order ${order.internalOrderId}`,
          requested.lineId
        );
      }
      const operatorRate = requested.taxRate?.trim() || null;
      if (line.channelTaxRate === null && operatorRate === null) {
        throw new UnmatchedLineWriteRefusedError(
          'tax-rate-required',
          `The channel reported no tax rate for line ${line.lineId}; pick one`,
          line.lineId
        );
      }
      if (operatorRate !== null && resolveNetSalesTaxRate(operatorRate).kind !== 'known') {
        throw new UnmatchedLineWriteRefusedError(
          'tax-rate-invalid',
          `"${operatorRate}" is not a tax rate code`,
          line.lineId
        );
      }
      return {
        internalOrderId: order.internalOrderId,
        lineId: line.lineId,
        // The channel's own rate wins; the operator's answer only fills a gap.
        taxRate: line.channelTaxRate === null ? operatorRate : null,
        acceptedByUserId: input.actorUserId,
        acceptedAt,
      };
    });
    await this.acceptances.upsertMany(rows);
    return { resume: await this.resumeService.resume(order.internalOrderId) };
  }

  async undoAcceptance(internalOrderId: string): Promise<UnmatchedLinesResumeResult> {
    const existing = await this.acceptances.findByOrderId(internalOrderId);
    if (existing.length === 0) {
      throw new UnmatchedLineWriteRefusedError(
        'no-acceptance',
        `Order ${internalOrderId} has no line processed without a product`
      );
    }
    if (await this.hasSalesDocument(internalOrderId)) {
      throw new UnmatchedLineWriteRefusedError(
        'document-exists',
        `A sales document exists for order ${internalOrderId}; the decision can no longer be undone`
      );
    }
    await this.acceptances.deleteByOrderId(internalOrderId);
    return { resume: await this.resumeService.resume(internalOrderId) };
  }

  /** A document exists, is being issued, or may exist (in doubt): undo is closed. */
  private async hasSalesDocument(internalOrderId: string): Promise<boolean> {
    const invoice = await this.invoices.getLatestInvoiceForOrder(internalOrderId);
    if (invoice?.blocksIssuanceElsewhere) return true;
    const registrations = await this.fiscalRegistrations.getByOrderId(internalOrderId);
    return registrations.some((record) => record.blocksFurtherRegistration);
  }

  private async requireAwaitingOrder(internalOrderId: string): Promise<OrderRecord> {
    const order = await this.orderRecords.findById(internalOrderId);
    if (!order || order.recordStatus !== 'awaiting_mapping') {
      throw new UnmatchedLineWriteRefusedError(
        'order-not-awaiting-mapping',
        `Order ${internalOrderId} is not waiting for a product match`
      );
    }
    return order;
  }

  private async requireUnmatchedLine(order: OrderRecord, lineId: string): Promise<UnmatchedOrderLine> {
    const line = (await this.unmatchedLinesOf(order)).find((l) => l.lineId === lineId);
    if (!line) {
      throw new UnmatchedLineWriteRefusedError(
        'line-not-unmatched',
        `Line ${lineId} is not an unmatched line of order ${order.internalOrderId}`,
        lineId
      );
    }
    return line;
  }

  private async unmatchedLinesOf(order: OrderRecord): Promise<UnmatchedOrderLine[]> {
    const out: UnmatchedOrderLine[] = [];
    for (const line of readRawLines(order.channelSnapshot)) {
      if (line.productRef === null) continue;
      try {
        const result = await this.refResolver.tryResolve(order.sourceConnectionId, line.productRef);
        if (result.resolved || result.kind !== 'missing_mapping') continue;
      } catch (error) {
        this.logger.warn(
          `Could not resolve line ${line.id} of order ${order.internalOrderId}: ${(error as Error).message}`
        );
        continue;
      }
      out.push({
        lineId: line.id,
        name: line.name,
        sku: line.sku,
        quantity: line.quantity,
        externalOfferId: line.productRef.type === 'offer' ? line.productRef.externalId : null,
        channelTaxRate: line.taxRate,
      });
    }
    return out;
  }
}

function readRawLines(snapshot: Record<string, unknown>): RawLine[] {
  const items = snapshot.items;
  if (!Array.isArray(items)) return [];
  const out: RawLine[] = [];
  for (const raw of items as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== 'string') continue;
    const ref = item.productRef as Record<string, unknown> | undefined;
    const productRef =
      ref && typeof ref.type === 'string' && typeof ref.externalId === 'string'
        ? ({ type: ref.type, externalId: ref.externalId } as IncomingOrderItemRef)
        : null;
    const taxRate = typeof item.taxRate === 'string' && item.taxRate.trim() !== '' ? item.taxRate.trim() : null;
    out.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name : null,
      sku: typeof item.sku === 'string' ? item.sku : null,
      quantity: typeof item.quantity === 'number' ? item.quantity : 0,
      taxRate,
      productRef,
    });
  }
  return out;
}
