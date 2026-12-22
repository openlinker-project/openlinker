/**
 * Return receive controller (#4624 E3)
 *
 * `GET /returns/:returnId/receive-view` - one returned parcel as the bench
 * opens it. Composes the return with its order (buyer name, ordered quantity),
 * the catalogue (barcode, picture) and the channel's connection name, so the
 * bench needs no read of its own into any of those registers.
 *
 * @module apps/api/src/returns/http
 */
import { Controller, Get, Inject, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  readOrderLabel,
  type IOrderRecordService,
  type OrderBundleComponent,
  type OrderItem,
  type OrderRecord,
} from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import {
  RETURN_CUSTODY_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  type IReturnCustodyService,
  ReturnNotFoundError,
  type IReturnsService,
  type ReturnLine,
  type ReturnRecord,
} from '@openlinker/core/returns';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CONNECTION_SERVICE_TOKEN,
  type IConnectionService,
} from '../../integrations/application/interfaces/connection.service.interface';
import { ReturnReceiveViewDto, type ReturnReceiveLineDto } from '../dto/return-receive-view.dto';

@ApiTags('returns')
@ApiBearerAuth()
@Controller('returns')
export class ReturnReceiveController {
  constructor(
    @Inject(RETURNS_SERVICE_TOKEN) private readonly returns: IReturnsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orderRecords: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN) private readonly products: IProductsService,
    @Inject(CONNECTION_SERVICE_TOKEN) private readonly connections: IConnectionService,
    @Inject(RETURN_CUSTODY_SERVICE_TOKEN) private readonly custody: IReturnCustodyService
  ) {}

  @Get('receive-queue')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Parcels waiting to be received at the bench (#4624)',
    description:
      'Returns with units still expected, newest first, each as the receive view describes it. ' +
      'Declared before `:returnId` routes so the literal path is not swallowed.',
  })
  @ApiResponse({ status: 200, type: [ReturnReceiveViewDto] })
  async getReceiveQueue(): Promise<ReturnReceiveViewDto[]> {
    const headers = await this.returns.listReturns({ segment: 'needs_receiving' }, QUEUE_LIMIT, 0);
    // shortcut: one detail read per parcel (the list read carries no lines), fine for a bench queue
    // of QUEUE_LIMIT; a batched lines read is the upgrade if the queue grows.
    const records = (await Promise.all(headers.map((h) => this.returns.getReturn(h.id)))).filter(
      (r): r is ReturnRecord => r !== null
    );
    return this.buildViews(records);
  }

  @Get(':returnId/receive-view')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'One returned parcel as the bench opens it (#4624)',
    description:
      'The buyer name on the order, the channel, what the buyer wrote, and each line with its ' +
      'barcode, picture, ordered quantity and receiving counters. No prices, no address, no refunds.',
  })
  @ApiResponse({ status: 200, type: ReturnReceiveViewDto })
  @ApiResponse({ status: 404, description: 'No such return' })
  async getReceiveView(@Param('returnId') returnId: string): Promise<ReturnReceiveViewDto> {
    const record = await this.returns.getReturn(returnId);
    if (record === null) throw new ReturnNotFoundError(returnId);
    const [view] = await this.buildViews([record]);
    // A return recorded in OpenLinker has no channel number; it is shown as the
    // order number with its place among the order's returns (#PS-1042-Z1).
    if (record.externalReturnId === null && record.internalOrderId !== null && record.externalOrderId) {
      const siblings = await this.returns.listReturns({ internalOrderId: record.internalOrderId }, 50, 0);
      const ordered = [...siblings].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const place = ordered.findIndex((r) => r.id === record.id) + 1;
      if (place > 0) view.displayNumber = `${record.externalOrderId}-Z${place}`;
    }
    // Where a restock lands, per line: one resolve each, so only on the parcel being opened.
    const targets = await Promise.all(
      view.lines.map((line) => this.custody.getRestockTarget(line.id))
    );
    return {
      ...view,
      lines: view.lines.map((line, i) => {
        const target = targets[i];
        return target?.status === 'resolved'
          ? {
              ...line,
              restockTo: target.connectionName,
              sourceRestocksOnReturn: target.sourceRestocksOnReturn,
            }
          : line;
      }),
    };
  }

  /** Batched: one read each of orders, connections, variants and products for all the parcels. */
  private async buildViews(records: ReturnRecord[]): Promise<ReturnReceiveViewDto[]> {
    const orderIds = [
      ...new Set(records.map((r) => r.internalOrderId).filter((id): id is string => id !== null)),
    ];
    const connectionIds = [...new Set(records.map((r) => r.sourceConnectionId))];
    const [orders, channels] = await Promise.all([
      Promise.all(orderIds.map((id) => this.orderRecords.getOrderRecord(id))),
      // A deleted or unreadable connection names no channel; the parcel still opens.
      Promise.all(connectionIds.map((id) => this.connections.get(id).catch(() => null))),
    ]);
    const orderById = new Map(orderIds.map((id, i) => [id, orders[i] ?? null]));
    const channelById = new Map(connectionIds.map((id, i) => [id, channels[i] ?? null]));

    const itemFor = (record: ReturnRecord, line: ReturnLine): OrderItem | undefined => {
      const items =
        record.internalOrderId === null
          ? []
          : orderById.get(record.internalOrderId)?.orderItems ?? [];
      return line.resolvedOrderLineId === null
        ? undefined
        : items.find((i) => i.id === line.resolvedOrderLineId);
    };
    // An order still awaiting a product mapping has no usable order lines, so
    // the line is never resolved; the channel's own item name, matched on the
    // offer the line names, still tells the operator what came back.
    const channelItemFor = (record: ReturnRecord, line: ReturnLine): { name: string; price?: number } | null => {
      if (!line.offerId || record.internalOrderId === null) return null;
      const items = orderById.get(record.internalOrderId)?.orderSnapshot['items'];
      if (!Array.isArray(items)) return null;
      const hit = items.find(
        (i): i is { name: string; price?: number } =>
          typeof i === 'object' &&
          i !== null &&
          (i as { sku?: unknown }).sku === line.offerId &&
          typeof (i as { name?: unknown }).name === 'string'
      );
      return hit ?? null;
    };
    const pairs = records.flatMap((record) =>
      record.lines.map((line) => ({ record, line, item: itemFor(record, line) }))
    );

    // A return line on a bundle order line is checked component by component.
    const componentsFor = (record: ReturnRecord, line: ReturnLine): OrderBundleComponent[] => {
      const order = record.internalOrderId === null ? null : orderById.get(record.internalOrderId);
      if (!order || line.resolvedOrderLineId === null) return [];
      return order.bundleLines.find((b) => b.lineId === line.resolvedOrderLineId)?.components ?? [];
    };
    const variantIds = [
      ...new Set(
        pairs
          .flatMap(({ record, line, item }) => [
            line.resolvedVariantId ?? item?.variantId ?? null,
            ...componentsFor(record, line).map((c) => c.variantId),
          ])
          .filter((id): id is string => id !== null && id !== '')
      ),
    ];
    const variants = new Map(
      (await this.products.getVariantsByIds(variantIds)).map((v) => [v.id, v])
    );
    const productIds = [
      ...new Set([
        ...[...variants.values()].map((v) => v.productId),
        ...pairs.map(({ item }) => item?.productId).filter((id): id is string => !!id),
        ...pairs.flatMap(({ record, line }) => componentsFor(record, line).map((c) => c.productId)),
      ]),
    ];
    const products = new Map(
      (await this.products.getProductsByIds(productIds)).map((p) => [p.id, p])
    );

    return records.map((record): ReturnReceiveViewDto => {
      const order =
        record.internalOrderId === null ? null : orderById.get(record.internalOrderId) ?? null;
      const channel = channelById.get(record.sourceConnectionId) ?? null;
      const lines = record.lines.map((line): ReturnReceiveLineDto => {
        const item = itemFor(record, line);
        const variant = variants.get(line.resolvedVariantId ?? item?.variantId ?? '');
        const productId = variant?.productId ?? item?.productId ?? null;
        const product = productId === null ? undefined : products.get(productId);
        return {
          id: line.id,
          name: line.name ?? product?.name ?? channelItemFor(record, line)?.name ?? null,
          sku: line.sku ?? variant?.sku ?? null,
          ean: variant?.ean ?? null,
          imageUrl:
            product && (product.images?.length ?? 0) > 0
              ? `/products/${product.id}/images/0`
              : null,
          quantityOrdered: item?.quantity ?? null,
          unitPriceGross:
            grossUnitPrice(item, order?.taxTreatment ?? null, orderTaxIsZero(order)) ??
            (order?.taxTreatment === 'exclusive' && !orderTaxIsZero(order)
              ? null
              : channelItemFor(record, line)?.price ?? null),
          quantityAdvised: line.quantityAdvised,
          quantityReceived: line.quantityReceived,
          quantityRestocked: line.quantityRestocked,
          quantityScrapped: line.quantityScrapped,
          quantitySetAside: line.quantitySetAside,
          condition: line.condition,
          setAsideReason: line.setAsideReason,
          custodyState: line.custodyState,
          serialNumbers: serialNumbersFor(record, line.lineIndex),
          restockTo: null,
          sourceRestocksOnReturn: false,
          components: componentsFor(record, line).map((c) => {
            const cv = variants.get(c.variantId);
            const cp = products.get(cv?.productId ?? c.productId);
            return {
              variantId: c.variantId,
              name: cp?.name ?? cv?.sku ?? null,
              sku: cv?.sku ?? null,
              ean: cv?.ean ?? null,
              imageUrl: cp && (cp.images?.length ?? 0) > 0 ? `/products/${cp.id}/images/0` : null,
              perUnit: c.perUnit,
            };
          }),
        };
      });
      return {
        returnId: record.id,
        displayNumber: record.sourceReference ?? record.externalReturnId ?? record.id,
        channelName: channel?.name ?? null,
        platformType: channel?.platformType ?? null,
        buyerName: order === null ? null : readOrderLabel(order.orderSnapshot).buyerName,
        buyerComment:
          record.lines.find((l) => l.note !== null && l.note.trim() !== '')?.note ?? null,
        reasonLabel: record.lines.find((l) => l.sourceReasonLabel)?.sourceReasonLabel ?? null,
        openedAt: record.openedAt?.toISOString() ?? null,
        waybill: waybillFor(record),
        lines,
      };
    });
  }
}

/** Most parcels the queue lists; a bench works the newest. */
const QUEUE_LIMIT = 50;

/**
 * The parcel's waybill when the source reported one in its payload (Allegro
 * `parcels[].waybill`). A key no source uses is simply absent.
 */
function waybillFor(record: ReturnRecord): string | null {
  const raw = record.rawPayload?.raw;
  const parcels =
    typeof raw === 'object' && raw !== null ? (raw as { parcels?: unknown }).parcels : undefined;
  if (!Array.isArray(parcels)) return null;
  for (const parcel of parcels) {
    const waybill =
      typeof parcel === 'object' && parcel !== null
        ? (parcel as { waybill?: unknown }).waybill
        : undefined;
    if (typeof waybill === 'string' && waybill.trim() !== '') return waybill.trim();
  }
  return null;
}

/** Serial numbers the source reported, kept in the return's raw payload per line index. */
function serialNumbersFor(record: ReturnRecord, lineIndex: number): string[] {
  const lines = record.rawPayload?.lines;
  if (!Array.isArray(lines)) return [];
  const entry = lines.find(
    (l): l is { lineIndex: number; serialNumbers?: unknown } =>
      typeof l === 'object' && l !== null && (l as { lineIndex?: unknown }).lineIndex === lineIndex
  );
  return Array.isArray(entry?.serialNumbers)
    ? entry.serialNumbers.filter((s): s is string => typeof s === 'string')
    : [];
}

/**
 * What the buyer paid per unit, gross, for display: the source's own gross
 * figure, else `price` when the order is gross-priced. A net-priced order with
 * no reported gross shows no price rather than a net one dressed as gross.
 */
function grossUnitPrice(
  item: OrderItem | undefined,
  taxTreatment: string | null,
  taxIsZero = false
): number | null {
  if (item === undefined) return null;
  if (item.unitPriceGross !== undefined) return item.unitPriceGross;
  return taxTreatment === 'exclusive' && !taxIsZero ? null : item.price;
}

/**
 * A net-priced order whose channel reported a tax of exactly 0 added nothing on
 * top of its prices, so net and gross are the same figure. An absent tax is
 * not zero: that order still shows no price.
 */
function orderTaxIsZero(order: OrderRecord | null | undefined): boolean {
  const totals = order?.orderSnapshot['totals'];
  return typeof totals === 'object' && totals !== null && (totals as { tax?: unknown }).tax === 0;
}
