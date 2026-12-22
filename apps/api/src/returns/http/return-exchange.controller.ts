/**
 * Return Exchange Controller (#4624 E5)
 *
 * Settles a return as an exchange: a replacement order with the chosen
 * products is created in the shop the operator names, through that shop's
 * ordinary order create (OrderProcessorManager), addressed to the buyer of the
 * original order and marked paid - the returned goods pay for it. Any price
 * difference goes back through the normal refund confirmation. A replacement
 * dearer than what came back is refused unless the operator confirmed the
 * buyer's top-up; the order is then created awaiting payment, because the
 * returned goods cover only part of it and OpenLinker does not collect the rest.
 *
 * At most one exchange per return: the claim is taken before the create and
 * given back only when the shop definitely refused it. A timeout may still have
 * created the order, so the claim stays and the answer says it is in doubt.
 *
 * @module apps/api/src/returns/http
 */
import { Body, Controller, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { INTEGRATIONS_SERVICE_TOKEN, type IIntegrationsService } from '@openlinker/core/integrations';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  OrderSnapshotUnavailableError,
  orderFromReadySnapshot,
  type IOrderRecordService,
  type OrderCreate,
  type OrderItem,
  type OrderProcessorManagerPort,
  type OrderRef,
} from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { RETURNS_SERVICE_TOKEN, blocksRefundAttempt, type IReturnsService } from '@openlinker/core/returns';
import { RETRY_CLASSIFIER_REGISTRY_TOKEN, type IRetryClassifierRegistry } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';

class ExchangeItemDto {
  @ApiProperty() @IsString() @IsNotEmpty() variantId!: string;
  @ApiProperty() @IsInt() @Min(1) quantity!: number;
}

export class CreateReturnExchangeDto {
  @ApiProperty({ description: 'The shop the replacement order is created in.' })
  @IsString()
  @IsNotEmpty()
  connectionId!: string;

  @ApiProperty({ type: [ExchangeItemDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ExchangeItemDto)
  items!: ExchangeItemDto[];

  @ApiProperty({
    required: false,
    description: 'The operator confirmed that the buyer pays the difference for a dearer replacement.',
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeTopUp?: boolean;
}

export class ReturnExchangeResponseDto {
  @ApiProperty() connectionId!: string;
  @ApiProperty() externalOrderId!: string;
  @ApiProperty({ description: 'The replacement value, gross, in the order currency.' }) value!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'What the buyer pays on top for a dearer replacement; 0 when the returned goods cover it.' }) topUp!: number;
}

const ORDER_PROCESSOR_MANAGER = 'OrderProcessorManager';

@ApiTags('returns')
@Controller('returns')
export class ReturnExchangeController {
  private readonly logger = new Logger(ReturnExchangeController.name);

  constructor(
    @Inject(RETURNS_SERVICE_TOKEN) private readonly returns: IReturnsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orderRecords: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN) private readonly products: IProductsService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN) private readonly integrations: IIntegrationsService,
    @Inject(RETRY_CLASSIFIER_REGISTRY_TOKEN) private readonly retryClassifiers: IRetryClassifierRegistry,
  ) {}

  @Post(':returnId/exchange')
  @Roles('admin', 'operator')
  @ApiOperation({ summary: 'Settle a return as an exchange: create the replacement order' })
  @ApiResponse({ status: 201, type: ReturnExchangeResponseDto })
  @ApiResponse({ status: 409, description: 'Refused, with a named reason' })
  @ApiResponse({
    status: 502,
    description:
      'RETURN_EXCHANGE_REFUSED: the shop refused the order and the claim is given back. ' +
      'RETURN_EXCHANGE_IN_DOUBT: the order may exist in the shop; the claim is kept.',
  })
  async exchange(@Param('returnId') returnId: string, @Body() dto: CreateReturnExchangeDto): Promise<ReturnExchangeResponseDto> {
    const refuse = (reason: string, status = HttpStatus.CONFLICT): never => {
      throw codedHttpError(status, 'RETURN_EXCHANGE_REFUSED', `Exchange refused: ${reason}`, { reason });
    };
    const record = await this.returns.getReturn(returnId);
    if (record === null) {
      throw codedHttpError(HttpStatus.NOT_FOUND, 'RETURN_NOT_FOUND', `Return ${returnId} not found`, { returnId });
    }
    if (record.exchange !== null) return refuse('already-exchanged');
    // An exchange pays the buyer in goods: never on top of money already sent
    // or possibly sent, and never for a return that is closed.
    if (record.lines.some((l) => blocksRefundAttempt(l.moneyState))) return refuse('already-refunded');
    if (record.declinedAt !== null) return refuse('declined');
    if (record.sourceCancelledSeenAt !== null) return refuse('cancelled');
    if (record.internalOrderId === null) return refuse('not-attributed');
    const orderRecord = await this.orderRecords.getOrderRecord(record.internalOrderId);
    if (orderRecord === null) return refuse('order-unavailable');
    let order;
    try {
      order = orderFromReadySnapshot(orderRecord, { requireBuyer: false });
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) return refuse('order-unavailable');
      throw error;
    }

    const variants = await this.products.getVariantsByIds(dto.items.map((i) => i.variantId));
    const parents = new Map(
      (await this.products.getProductsByIds([...new Set(variants.map((v) => v.productId))])).map((p) => [p.id, p]),
    );
    const items: OrderItem[] = [];
    for (const [index, wanted] of dto.items.entries()) {
      const variant = variants.find((v) => v.id === wanted.variantId);
      const product = variant ? parents.get(variant.productId) : undefined;
      const price = variant?.price ?? product?.price ?? null;
      if (!variant || price === null) return refuse('product-without-price', HttpStatus.BAD_REQUEST);
      items.push({
        id: `exchange-${index + 1}`,
        productId: variant.productId,
        variantId: variant.id,
        quantity: wanted.quantity,
        price,
        unitPriceGross: price,
        ...(variant.sku ? { sku: variant.sku } : {}),
        ...(product?.name ? { name: product.name } : {}),
      });
    }
    const value = Math.round(items.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100) / 100;
    const returnedValue = (order.items ?? [])
      .filter((item) => record.lines.some((l) => l.resolvedOrderLineId === item.id))
      .reduce((sum, item) => {
        const line = record.lines.find((l) => l.resolvedOrderLineId === item.id);
        return sum + (item.unitPriceGross ?? item.price) * (line?.quantityAdvised ?? 0);
      }, 0);
    const topUp = returnedValue > 0 ? Math.max(0, Math.round((value - returnedValue) * 100) / 100) : 0;
    if (topUp > 0 && dto.acknowledgeTopUp !== true) return refuse('replacement-dearer');

    let adapter: OrderProcessorManagerPort;
    try {
      adapter = await this.integrations.getCapabilityAdapter<OrderProcessorManagerPort>(dto.connectionId, ORDER_PROCESSOR_MANAGER);
    } catch {
      return refuse('shop-cannot-create-orders');
    }
    if (!(await this.returns.claimExchange(returnId, dto.connectionId))) return refuse('already-exchanged');

    const currency = order.totals.currency;
    const create: OrderCreate = {
      // Per RETURN, not per order: an order with two returns gets two
      // exchanges, and a shop that recovers an order by its number (PrestaShop
      // does) must not hand the second the first's order. Deterministic, so a
      // retry of the same exchange still finds its own order.
      orderNumber: `${order.orderNumber ?? order.id}-W${returnId.slice(-4).toUpperCase()}`,
      // An order still owed money is pending: a shop picks its order state from the status, not the payment flag.
      status: topUp > 0 ? 'pending' : 'processing',
      items,
      ...(order.customerId ? { customerId: order.customerId } : {}),
      totals: { subtotal: value, tax: 0, shipping: 0, total: value, currency, taxTreatment: 'inclusive' },
      ...(order.shippingAddress ? { shippingAddress: order.shippingAddress } : {}),
      ...(order.billingAddress ? { billingAddress: order.billingAddress } : {}),
      ...(order.shipping ? { shipping: order.shipping } : {}),
      ...(order.pickupPoint ? { pickupPoint: order.pickupPoint } : {}),
      source: { connectionId: orderRecord.sourceConnectionId, eventId: `exchange:${returnId}` },
      paymentStatus: topUp > 0 ? 'awaiting' : 'paid',
      metadata: { exchangeForReturnId: returnId, exchangeForOrderId: order.id, ...(topUp > 0 ? { buyerTopUp: topUp } : {}) },
    };
    let ref: OrderRef;
    try {
      ref = await adapter.createOrder(create);
    } catch (error) {
      const providerMessage = error instanceof Error ? error.message : String(error);
      // The shop plugin's own classifier is what says "deterministic": only then
      // is it known that no order was made, so only then may a retry try again.
      if (this.retryClassifiers.isNonRetryable(error)) {
        await this.returns.releaseExchange(returnId);
        throw codedHttpError(
          HttpStatus.BAD_GATEWAY,
          'RETURN_EXCHANGE_REFUSED',
          `The shop refused the replacement order: ${providerMessage}`,
          { reason: 'shop-refused' },
          { providerMessage },
        );
      }
      this.logger.error(`Exchange for return ${returnId}: the replacement order may exist in ${dto.connectionId} - ${providerMessage}`);
      throw codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'RETURN_EXCHANGE_IN_DOUBT',
        `It is not known whether the shop created the replacement order: ${providerMessage}`,
        { reason: 'shop-in-doubt' },
      );
    }
    try {
      await this.returns.recordExchangeCreated(returnId, ref.orderId);
    } catch (error) {
      // The order exists; giving the claim back would let a retry create a second one.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Exchange for return ${returnId}: order ${ref.orderId} was created but not recorded - ${message}`);
      throw codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'RETURN_EXCHANGE_IN_DOUBT',
        `The replacement order ${ref.orderId} was created but could not be recorded`,
        { reason: 'record-failed', externalOrderId: ref.orderId },
      );
    }
    return { connectionId: dto.connectionId, externalOrderId: ref.orderId, value, currency, topUp };
  }
}
