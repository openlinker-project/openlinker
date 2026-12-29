/**
 * Return Exchange Controller (#4624 E5)
 *
 * The HTTP door to `IReturnExchangeService`: settle a return as an exchange,
 * and resolve an exchange that ended in doubt. Pricing, the claim, the order
 * create and the record live in the service; its refusals reach
 * `ReturnsExceptionFilter` as `ReturnExchangeRefusedError`, not caught here.
 *
 * The one thing passed in is the order read: `ReturnsModule` cannot import
 * `OrdersModule`, so the service takes `IOrderRecordService` as an argument.
 *
 * @module apps/api/src/returns/http
 */
import { Body, Controller, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { ORDER_RECORD_SERVICE_TOKEN, type IOrderRecordService } from '@openlinker/core/orders';
import {
  RETURN_EXCHANGE_SERVICE_TOKEN,
  type IReturnExchangeService,
} from '@openlinker/core/returns';
import { Roles } from '../../auth/decorators/roles.decorator';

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
    description:
      'The operator confirmed that the buyer pays the difference for a dearer replacement.',
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeTopUp?: boolean;
}

export class ResolveReturnExchangeDto {
  @ApiProperty({
    required: false,
    description: 'The replacement order the operator found in the shop.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  externalOrderId?: string;

  @ApiProperty({
    required: false,
    description: 'The operator checked the shop and no replacement order exists.',
  })
  @IsOptional()
  @IsBoolean()
  notCreated?: boolean;
}

export class ResolveReturnExchangeResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The recorded replacement order; null when the claim was given back.',
  })
  externalOrderId!: string | null;
}

export class ReturnExchangeResponseDto {
  @ApiProperty() connectionId!: string;
  @ApiProperty() externalOrderId!: string;
  @ApiProperty({ description: 'The replacement value, gross, in the order currency.' })
  value!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({
    description:
      'What the buyer pays on top for a dearer replacement; 0 when the returned goods cover it.',
  })
  topUp!: number;
}

@ApiTags('returns')
@Controller('returns')
export class ReturnExchangeController {
  constructor(
    @Inject(RETURN_EXCHANGE_SERVICE_TOKEN) private readonly exchanges: IReturnExchangeService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN) private readonly orderRecords: IOrderRecordService
  ) {}

  @Post(':returnId/exchange')
  @Roles('admin', 'operator')
  @ApiOperation({ summary: 'Settle a return as an exchange: create the replacement order' })
  @ApiResponse({ status: 201, type: ReturnExchangeResponseDto })
  @ApiResponse({
    status: 409,
    description: 'RETURN_EXCHANGE_REFUSED with a named reason, e.g. `returned-value-unknown`',
  })
  @ApiResponse({
    status: 502,
    description:
      'RETURN_EXCHANGE_REFUSED: the shop refused the order and the claim is given back. ' +
      'RETURN_EXCHANGE_IN_DOUBT: the order may exist in the shop; the claim is kept until resolved.',
  })
  exchange(
    @Param('returnId') returnId: string,
    @Body() dto: CreateReturnExchangeDto
  ): Promise<ReturnExchangeResponseDto> {
    return this.exchanges.createExchange({ returnId, ...dto }, this.orderRecords);
  }

  @Post(':returnId/exchange/resolve')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Resolve an exchange that ended in doubt',
    description:
      'Send `externalOrderId` for the replacement order found in the shop, or `notCreated: true` when there is none ' +
      '(the claim is given back and the return can be settled again). Exactly one of the two.',
  })
  @ApiResponse({ status: 201, type: ResolveReturnExchangeResponseDto })
  @ApiResponse({
    status: 400,
    description: 'RETURN_EXCHANGE_REFUSED `resolve-invalid`: both answers or neither',
  })
  @ApiResponse({
    status: 409,
    description:
      'RETURN_EXCHANGE_REFUSED `not-in-doubt`: no exchange is waiting on an answer; ' +
      '`exchange-in-progress`: `notCreated` within 10 minutes of the claim, while the create may still run',
  })
  async resolve(
    @Param('returnId') returnId: string,
    @Body() dto: ResolveReturnExchangeDto
  ): Promise<ResolveReturnExchangeResponseDto> {
    const record = await this.exchanges.resolveInDoubt({ returnId, ...dto });
    return { externalOrderId: record.exchange?.externalOrderId ?? null };
  }
}
