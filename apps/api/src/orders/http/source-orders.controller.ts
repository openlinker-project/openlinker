/**
 * Source Orders Controller (#4458)
 *
 * Fetch ONE order from an order source on an operator's request: a preview of
 * the order as the source reports it, and a request that queues a fresh sync
 * job for it. The sync is the ordinary update-or-create ingestion, so an order
 * already in OpenLinker is updated, never duplicated.
 *
 * Same audience as the destination retry (`@Roles('admin', 'operator')`): both
 * re-run ingestion for one order. The preview writes nothing but calls the
 * source on the connection's quota, so the read-only role does not get it.
 *
 * @module apps/api/src/orders/http
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  SOURCE_ORDER_FETCH_SERVICE_TOKEN,
  SourceOrderLookupFailedException,
  SourceOrderNotFoundException,
  SourceOrderSyncInProgressException,
  type ISourceOrderFetchService,
} from '@openlinker/core/orders';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  SourceOrderPreviewResponseDto,
  SourceOrderReferenceDto,
  SourceOrderSyncResponseDto,
  toSourceOrderPreviewDto,
  toSourceOrderSyncDto,
} from './dto/source-order.dto';

@ApiBearerAuth()
@ApiTags('orders')
@Controller('connections/:connectionId/source-orders')
export class SourceOrdersController {
  constructor(
    @Inject(SOURCE_ORDER_FETCH_SERVICE_TOKEN)
    private readonly service: ISourceOrderFetchService
  ) {}

  @Roles('admin', 'operator')
  @Get('preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Show one order as the source reports it',
    description:
      "Resolves the pasted reference (order id, or a payment reference where the source supports it), reads the order from the source and reports whether OpenLinker already has it and whether a fetch is already queued. Nothing is written.",
  })
  @ApiResponse({ status: 200, type: SourceOrderPreviewResponseDto })
  @ApiResponse({ status: 404, description: 'SOURCE_ORDER_NOT_FOUND: the source knows no such order.' })
  @ApiResponse({ status: 502, description: 'SOURCE_ORDER_LOOKUP_FAILED: the source could not be asked.' })
  async preview(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() query: SourceOrderReferenceDto
  ): Promise<SourceOrderPreviewResponseDto> {
    try {
      return toSourceOrderPreviewDto(await this.service.preview(connectionId, query.reference));
    } catch (error) {
      throw mapSourceOrderError(error);
    }
  }

  @Roles('admin', 'operator')
  @Post('sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Fetch one order from the source now',
    description:
      'Queues `marketplace.order.sync` for the resolved order under a new idempotency key, so an earlier job for the same order (window import, feed event) never swallows it. Refused with 409 while a fetch of the order is queued or running.',
  })
  @ApiResponse({ status: 202, type: SourceOrderSyncResponseDto })
  @ApiResponse({ status: 404, description: 'SOURCE_ORDER_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'SOURCE_ORDER_SYNC_IN_PROGRESS' })
  @ApiResponse({ status: 502, description: 'SOURCE_ORDER_LOOKUP_FAILED' })
  async sync(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() body: SourceOrderReferenceDto
  ): Promise<SourceOrderSyncResponseDto> {
    try {
      return toSourceOrderSyncDto(await this.service.requestSync(connectionId, body.reference));
    } catch (error) {
      throw mapSourceOrderError(error);
    }
  }
}

function mapSourceOrderError(error: unknown): unknown {
  if (error instanceof SourceOrderNotFoundException) {
    return codedHttpError(HttpStatus.NOT_FOUND, 'SOURCE_ORDER_NOT_FOUND', error.message, {
      connectionId: error.connectionId,
      reference: error.reference,
    });
  }
  if (error instanceof SourceOrderLookupFailedException) {
    return codedHttpError(HttpStatus.BAD_GATEWAY, 'SOURCE_ORDER_LOOKUP_FAILED', error.message, {
      connectionId: error.connectionId,
      reference: error.reference,
    });
  }
  if (error instanceof SourceOrderSyncInProgressException) {
    return codedHttpError(HttpStatus.CONFLICT, 'SOURCE_ORDER_SYNC_IN_PROGRESS', error.message, {
      connectionId: error.connectionId,
      externalOrderId: error.externalOrderId,
      jobId: error.jobId,
    });
  }
  return error;
}
