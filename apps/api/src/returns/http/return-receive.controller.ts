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
  type OrderItem,
} from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import {
  RETURNS_SERVICE_TOKEN,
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
    @Inject(CONNECTION_SERVICE_TOKEN) private readonly connections: IConnectionService
  ) {}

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

    const [order, channel] = await Promise.all([
      record.internalOrderId === null ? null : this.orderRecords.getOrderRecord(record.internalOrderId),
      // A deleted or unreadable connection names no channel; the parcel still opens.
      this.connections.get(record.sourceConnectionId).catch(() => null),
    ]);
    const orderItems = order?.orderItems ?? [];
    const itemFor = (line: ReturnLine): OrderItem | undefined =>
      line.resolvedOrderLineId === null ? undefined : orderItems.find((i) => i.id === line.resolvedOrderLineId);

    const variantIds = [
      ...new Set(
        record.lines
          .map((line) => line.resolvedVariantId ?? itemFor(line)?.variantId ?? null)
          .filter((id): id is string => id !== null)
      ),
    ];
    const variants = new Map((await this.products.getVariantsByIds(variantIds)).map((v) => [v.id, v]));
    const productIds = [
      ...new Set([
        ...[...variants.values()].map((v) => v.productId),
        ...record.lines.map((line) => itemFor(line)?.productId).filter((id): id is string => !!id),
      ]),
    ];
    const products = new Map((await this.products.getProductsByIds(productIds)).map((p) => [p.id, p]));

    const lines = record.lines.map((line): ReturnReceiveLineDto => {
      const item = itemFor(line);
      const variant = variants.get(line.resolvedVariantId ?? item?.variantId ?? '');
      const productId = variant?.productId ?? item?.productId ?? null;
      const product = productId === null ? undefined : products.get(productId);
      return {
        id: line.id,
        name: line.name ?? product?.name ?? null,
        sku: line.sku ?? variant?.sku ?? null,
        ean: variant?.ean ?? null,
        imageUrl: product && (product.images?.length ?? 0) > 0 ? `/products/${product.id}/images/0` : null,
        quantityOrdered: item?.quantity ?? null,
        quantityAdvised: line.quantityAdvised,
        quantityReceived: line.quantityReceived,
        quantityRestocked: line.quantityRestocked,
        quantityScrapped: line.quantityScrapped,
        quantitySetAside: line.quantitySetAside,
        condition: line.condition,
        setAsideReason: line.setAsideReason,
        custodyState: line.custodyState,
        serialNumbers: serialNumbersFor(record, line.lineIndex),
      };
    });

    return {
      returnId: record.id,
      displayNumber: record.externalReturnId ?? record.id,
      channelName: channel?.name ?? null,
      platformType: channel?.platformType ?? null,
      buyerName: order === null ? null : readOrderLabel(order.orderSnapshot).buyerName,
      buyerComment: record.lines.find((l) => l.note !== null && l.note.trim() !== '')?.note ?? null,
      reasonLabel: record.lines.find((l) => l.sourceReasonLabel)?.sourceReasonLabel ?? null,
      openedAt: record.openedAt?.toISOString() ?? null,
      lines,
    };
  }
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
