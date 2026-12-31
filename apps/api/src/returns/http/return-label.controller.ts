/**
 * Return Label Controller (#4624 E5)
 *
 * Buys the label the buyer uses to send a return back: from any locker to the
 * merchant's receiving locker. The buyer's contact comes from the order; the
 * carrier connection and the receiving locker are the operator's choice.
 *
 * @module apps/api/src/returns/http
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN, ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import { Body, Controller, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  OrderSnapshotUnavailableError,
  orderFromReadySnapshot,
  type IOrderRecordService,
} from '@openlinker/core/orders';
import { RETURNS_SERVICE_TOKEN, type IReturnsService } from '@openlinker/core/returns';
import {
  RETURN_LABEL_SERVICE_TOKEN,
  ReturnLabelUnsupportedException,
  ShipmentDispatchContendedException,
  ShippingProviderRejectionException,
  resolveAutoDispatchRecipient,
  type IReturnLabelService,
} from '@openlinker/core/shipping';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';

const LOCKER_SIZES = ['small', 'medium', 'large'] as const;

export class IssueReturnLabelDto {
  @ApiProperty({ description: 'The carrier connection that sells the label.' })
  @IsString()
  @IsNotEmpty()
  connectionId!: string;

  @ApiProperty({ description: "The merchant's receiving locker id, e.g. WAW01M." })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  receivingPointId!: string;

  @ApiProperty({ enum: LOCKER_SIZES })
  @IsIn([...LOCKER_SIZES])
  template!: (typeof LOCKER_SIZES)[number];
}

export class ReturnLabelResponseDto {
  @ApiProperty() shipmentId!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ nullable: true }) trackingNumber!: string | null;
  @ApiProperty({ nullable: true }) providerShipmentId!: string | null;
}

@ApiTags('returns')
@Controller('returns')
export class ReturnLabelController {
  constructor(
    @Inject(RETURNS_SERVICE_TOKEN) private readonly returns: IReturnsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orderRecords: IOrderRecordService,
    @Inject(RETURN_LABEL_SERVICE_TOKEN) private readonly labels: IReturnLabelService,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN) private readonly salesSpaceScope: ISalesSpaceScopeService,
  ) {}

  @Post(':returnId/return-label')
  @Roles('admin', 'operator')
  @ApiOperation({ summary: 'Buy the label the buyer sends the return back with' })
  @ApiResponse({ status: 201, type: ReturnLabelResponseDto })
  @ApiResponse({
    status: 409,
    description:
      'The return names no order, the order lacks the buyer contact, or another label request for the order is in progress or in doubt (nothing was bought by this attempt)',
  })
  @ApiResponse({ status: 502, description: 'The carrier refused the label' })
  async issue(@Param('returnId') returnId: string, @Body() dto: IssueReturnLabelDto): Promise<ReturnLabelResponseDto> {
    const record = await this.returns.getReturn(returnId);
    if (record === null) {
      throw codedHttpError(HttpStatus.NOT_FOUND, 'RETURN_NOT_FOUND', `Return ${returnId} not found`, { returnId });
    }
    const refuse = (reason: string): never => {
      throw codedHttpError(HttpStatus.CONFLICT, 'RETURN_LABEL_REFUSED', `Return label refused: ${reason}`, { reason });
    };
    if (record.internalOrderId === null) refuse('not-attributed');
    const orderRecord = await this.orderRecords.getOrderRecord(record.internalOrderId as string);
    if (orderRecord === null) return refuse('order-unavailable');
    let order;
    try {
      order = orderFromReadySnapshot(orderRecord, { requireBuyer: false });
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) return refuse('order-unavailable');
      throw error;
    }
    const buyer = resolveAutoDispatchRecipient({
      address: order.shippingAddress,
      customerEmail: order.customerEmail,
      deliveryIntent: 'pickup_point',
    });
    if (buyer === null) return refuse('buyer-contact-missing');

    await this.salesSpaceScope.assertMayWorkTogether(orderRecord.sourceConnectionId, dto.connectionId);
    try {
      const shipment = await this.labels.issue({
        orderId: orderRecord.internalOrderId,
        connectionId: dto.connectionId,
        buyer,
        receivingPointId: dto.receivingPointId.trim().toUpperCase(),
        parcel: { template: dto.template },
      });
      return {
        shipmentId: shipment.id,
        status: shipment.status,
        trackingNumber: shipment.trackingNumber,
        providerShipmentId: shipment.providerShipmentId,
      };
    } catch (error) {
      if (error instanceof ReturnLabelUnsupportedException) refuse('carrier-unsupported');
      // Same code the outbound dispatch route answers with: retryable, no charge.
      if (error instanceof ShipmentDispatchContendedException) {
        throw codedHttpError(HttpStatus.CONFLICT, 'SHIPMENT_DISPATCH_CONTENDED', error.message, {
          orderId: error.orderId,
        });
      }
      if (error instanceof ShippingProviderRejectionException) {
        throw codedHttpError(
          HttpStatus.BAD_GATEWAY,
          'SHIPPING_PROVIDER_REJECTED',
          error.message,
          { provider: error.providerName, ...(error.providerCode !== null ? { providerCode: error.providerCode } : {}) },
          { providerCode: error.providerCode, details: error.providerDetails },
        );
      }
      throw error;
    }
  }
}
