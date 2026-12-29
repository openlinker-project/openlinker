/**
 * Courier Handover Controller (#831)
 *
 * "Przekaż kurierowi": hand a batch of one carrier account's parcels to the
 * courier, list today's handovers, download a stored protocol. Its own prefix
 * rather than `shipments/handovers`, which `GET shipments/:id` would swallow.
 *
 * @module apps/api/src/shipping/http
 */
import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import {
  COURIER_HANDOVER_SERVICE_TOKEN,
  CourierHandoverProtocolNotFoundException,
  InvalidProtocolBatchException,
  ShippingProviderRejectionException,
  type ICourierHandoverService,
} from '@openlinker/core/shipping';

import {
  buildOrderSummary,
  ORDER_RECORD_SERVICE_TOKEN,
  type IOrderRecordService,
  type OrderSummary,
} from '@openlinker/core/orders';

import { Logger } from '@openlinker/shared/logging';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  CourierHandoverResponseDto,
  CourierHandoverResultResponseDto,
  CreateCourierHandoverDto,
  COURIER_HANDOVER_MAX_RANGE_DAYS,
  ListCourierHandoversQueryDto,
} from './dto/courier-handover.dto';
import { extensionForContentType } from './shipment.controller';

const DAY_MS = 24 * 60 * 60 * 1000;

@ApiBearerAuth()
@ApiTags('shipments')
@Controller('courier-handovers')
export class CourierHandoverController {
  private readonly logger = new Logger(CourierHandoverController.name);

  constructor(
    @Inject(COURIER_HANDOVER_SERVICE_TOKEN)
    private readonly handovers: ICourierHandoverService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
  ) {}

  @Post()
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hand parcels to the courier: claim them, store the protocol, tell the waiting channels',
  })
  @ApiResponse({ status: 200, type: CourierHandoverResultResponseDto })
  @ApiResponse({ status: 400, description: 'No shipments provided' })
  @ApiResponse({
    status: 200,
    description: 'Handed over even when the carrier refuses or postpones the protocol; see handover.protocolIssue',
  })
  async create(
    @Body() dto: CreateCourierHandoverDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CourierHandoverResultResponseDto> {
    try {
      const result = await this.handovers.handOver({
        connectionId: dto.connectionId,
        shipmentIds: dto.shipmentIds,
        actorUserId: user.id,
      });
      return CourierHandoverResultResponseDto.fromResult(result);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Get()
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: "A carrier account's courier handovers, newest first" })
  @ApiResponse({ status: 200, type: [CourierHandoverResponseDto] })
  @ApiResponse({ status: 400, description: `\`until\` not after \`since\`, or more than ${COURIER_HANDOVER_MAX_RANGE_DAYS} days apart` })
  async list(@Query() query: ListCourierHandoversQueryDto): Promise<CourierHandoverResponseDto[]> {
    const until = query.until ? new Date(query.until) : undefined;
    const since = query.since ? new Date(query.since) : new Date((until?.getTime() ?? Date.now()) - DAY_MS);
    if (until && (until <= since || until.getTime() - since.getTime() > COURIER_HANDOVER_MAX_RANGE_DAYS * DAY_MS)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'COURIER_HANDOVER_RANGE_INVALID',
        `until must be after since and at most ${COURIER_HANDOVER_MAX_RANGE_DAYS} days later`,
        { maxDays: COURIER_HANDOVER_MAX_RANGE_DAYS },
      );
    }
    const listed = await this.handovers.listHandovers(query.connectionId, since, until);
    const summaries = await this.orderSummaries(listed.flatMap(({ parcels }) => parcels.map((p) => p.orderId)));
    return listed.map(({ handover, parcels }) => CourierHandoverResponseDto.fromDomain(handover, parcels, summaries));
  }

  /** One batched read; a failure leaves the summaries out rather than the list. */
  private async orderSummaries(orderIds: string[]): Promise<Map<string, OrderSummary | null>> {
    const distinct = [...new Set(orderIds)];
    if (distinct.length === 0) return new Map();
    try {
      const records = await this.orders.findByIds(distinct);
      const byId = new Map(records.map((record) => [record.internalOrderId, record]));
      return new Map(distinct.map((id) => [id, buildOrderSummary(byId.get(id))]));
    } catch (error) {
      this.logger.warn(
        `courier_handover_order_summaries_failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return new Map();
    }
  }

  @Get(':id/protocol')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Download the protocol stored with a courier handover' })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'Protocol bytes as the carrier issued them' })
  @ApiQuery({
    name: 'part',
    required: false,
    type: Number,
    description: 'Which part of a split protocol (DHL issues one per label day); 0 = the first.',
  })
  @ApiResponse({ status: 404, description: 'No such handover, or its carrier issued no protocol' })
  async downloadProtocol(
    @Param('id') id: string,
    @Query('part', new DefaultValuePipe(0), ParseIntPipe) part: number,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const { contentType, body, label } = await this.handovers.getProtocol(id, part);
      res.setHeader('Content-Type', contentType);
      // The label is a carrier day like 2026-12-08: safe in a filename.
      const suffix = label ? `-${label.replace(/[^0-9A-Za-z-]/g, '')}` : '';
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ol-handover-protocol${suffix}.${extensionForContentType(contentType)}"`,
      );
      res.send(Buffer.from(body));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Post(':id/protocol/retry')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ask the carrier again for a handover that has no protocol yet' })
  @ApiResponse({ status: 200, type: CourierHandoverResponseDto })
  async retryProtocol(@Param('id') id: string): Promise<CourierHandoverResponseDto> {
    try {
      return CourierHandoverResponseDto.fromDomain(await this.handovers.retryProtocol(id));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  private toHttpException(error: unknown): unknown {
    if (error instanceof CourierHandoverProtocolNotFoundException) {
      return codedHttpError(HttpStatus.NOT_FOUND, 'COURIER_HANDOVER_PROTOCOL_NOT_FOUND', error.message, {
        handoverId: error.handoverId,
      });
    }
    if (error instanceof InvalidProtocolBatchException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'HANDOVER_PROTOCOL_BATCH_INVALID', error.message);
    }
    if (error instanceof ShippingProviderRejectionException) {
      // Write-gated route: the caller may read the carrier's own message.
      return codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'SHIPPING_PROVIDER_REJECTED',
        error.message,
        {
          provider: error.providerName,
          ...(error.providerCode !== null ? { providerCode: error.providerCode } : {}),
        },
        { providerCode: error.providerCode, details: error.providerDetails },
      );
    }
    return error instanceof Error ? error : new BadRequestException(String(error));
  }
}
