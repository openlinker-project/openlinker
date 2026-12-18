/**
 * Order Unmatched Lines Controller (#4461)
 *
 * The ways out of an order waiting for a product match: list its unmatched
 * lines, match an offer to a catalogue product, process lines without a
 * product, and undo that while no sales document exists.
 *
 * Writes are `admin` + `operator` (the order-detail write audience); the read
 * adds `viewer` so a read-only role sees the state it cannot change.
 *
 * @module apps/api/src/orders/http
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { ApiErrorCode } from '@openlinker/shared/errors';
import {
  ORDER_UNMATCHED_LINES_SERVICE_TOKEN,
  UnmatchedLineWriteRefusedError,
  type IOrderUnmatchedLinesService,
  type UnmatchedLineErrorCode,
} from '@openlinker/core/orders';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../auth/auth.types';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  AcceptUnmatchedLinesRequestDto,
  MatchUnmatchedOfferRequestDto,
  UnmatchedLinesResponseDto,
  UnmatchedLinesWriteResponseDto,
} from './dto/order-unmatched-lines.dto';

const REFUSAL: Record<UnmatchedLineErrorCode, { status: number; code: ApiErrorCode }> = {
  'order-not-awaiting-mapping': { status: HttpStatus.CONFLICT, code: 'ORDER_UNMATCHED_NOT_AWAITING' },
  'line-not-unmatched': { status: HttpStatus.CONFLICT, code: 'ORDER_UNMATCHED_LINE_NOT_FOUND' },
  'line-has-no-offer': { status: HttpStatus.CONFLICT, code: 'ORDER_UNMATCHED_LINE_HAS_NO_OFFER' },
  'offer-already-matched': {
    status: HttpStatus.CONFLICT,
    code: 'ORDER_UNMATCHED_OFFER_ALREADY_MATCHED',
  },
  'variant-not-found': { status: HttpStatus.BAD_REQUEST, code: 'ORDER_UNMATCHED_VARIANT_NOT_FOUND' },
  'tax-rate-required': { status: HttpStatus.BAD_REQUEST, code: 'ORDER_UNMATCHED_TAX_RATE_REQUIRED' },
  'tax-rate-invalid': { status: HttpStatus.BAD_REQUEST, code: 'ORDER_UNMATCHED_TAX_RATE_INVALID' },
  'no-acceptance': { status: HttpStatus.CONFLICT, code: 'ORDER_UNMATCHED_NO_ACCEPTANCE' },
  'document-exists': { status: HttpStatus.CONFLICT, code: 'ORDER_UNMATCHED_DOCUMENT_EXISTS' },
};

function toHttp(error: unknown, orderId: string): unknown {
  if (!(error instanceof UnmatchedLineWriteRefusedError)) return error;
  const { status, code } = REFUSAL[error.code];
  const params: Record<string, string> =
    error.lineId === null ? { orderId } : { orderId, lineId: error.lineId };
  return codedHttpError(status, code, error.message, params);
}

@ApiBearerAuth()
@ApiTags('orders')
@Controller('orders/:internalOrderId/unmatched-lines')
export class OrderUnmatchedLinesController {
  constructor(
    @Inject(ORDER_UNMATCHED_LINES_SERVICE_TOKEN)
    private readonly service: IOrderUnmatchedLinesService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get()
  @ApiOperation({ summary: "The order's lines with no catalogue product, and the operator's decisions." })
  @ApiResponse({ status: 200, type: UnmatchedLinesResponseDto })
  async list(@Param('internalOrderId') internalOrderId: string): Promise<UnmatchedLinesResponseDto> {
    const [lines, acceptances] = await Promise.all([
      this.service.listUnmatchedLines(internalOrderId),
      this.service.listAcceptances(internalOrderId),
    ]);
    return {
      lines: lines.map((line) => ({ ...line })),
      acceptances: acceptances.map((row) => ({
        lineId: row.lineId,
        taxRate: row.taxRate,
        acceptedByUserId: row.acceptedByUserId,
        acceptedAt: row.acceptedAt.toISOString(),
      })),
    };
  }

  @Roles('admin', 'operator')
  @Post('match')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Match the offer of an unmatched line to a catalogue product',
    description:
      'Saves the offer -> variant mapping on the order source connection, then re-syncs this ' +
      'order and every other order still waiting on the same offer.',
  })
  @ApiResponse({ status: 200, type: UnmatchedLinesWriteResponseDto })
  @ApiResponse({ status: 400, description: 'The variant does not exist' })
  @ApiResponse({ status: 409, description: 'Not awaiting a match, line not unmatched, or offer matched elsewhere' })
  async match(
    @Param('internalOrderId') internalOrderId: string,
    @Body() body: MatchUnmatchedOfferRequestDto
  ): Promise<UnmatchedLinesWriteResponseDto> {
    try {
      const result = await this.service.matchOffer({
        internalOrderId,
        lineId: body.lineId,
        variantId: body.variantId,
      });
      return { resume: result.resume.status, otherOrdersEnqueued: result.otherOrdersEnqueued };
    } catch (error) {
      throw toHttp(error, internalOrderId);
    }
  }

  @Roles('admin', 'operator')
  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Process unmatched lines without a catalogue product',
    description:
      'The lines become unmatched ones (the orders-only path): the sales document uses the ' +
      "channel's name, price and rate, stock is untouched, and a destination shop without the " +
      'product skips the order. A rate is required for a line the channel reported none for. ' +
      'Undo with DELETE while no sales document exists.',
  })
  @ApiResponse({ status: 200, type: UnmatchedLinesWriteResponseDto })
  @ApiResponse({ status: 400, description: 'A rate is missing or invalid' })
  @ApiResponse({ status: 409, description: 'Not awaiting a match, or a line is not unmatched' })
  async accept(
    @Param('internalOrderId') internalOrderId: string,
    @Body() body: AcceptUnmatchedLinesRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<UnmatchedLinesWriteResponseDto> {
    try {
      const result = await this.service.acceptLines({
        internalOrderId,
        lines: body.lines.map((line) => ({ lineId: line.lineId, taxRate: line.taxRate ?? null })),
        actorUserId: user?.id ?? null,
      });
      return { resume: result.resume.status };
    } catch (error) {
      throw toHttp(error, internalOrderId);
    }
  }

  @Roles('admin', 'operator')
  @Delete('accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Undo processing without a product',
    description: 'Allowed until a sales document exists; the order goes back to waiting for a match.',
  })
  @ApiResponse({ status: 200, type: UnmatchedLinesWriteResponseDto })
  @ApiResponse({ status: 409, description: 'Nothing to undo, or a sales document exists' })
  async undo(@Param('internalOrderId') internalOrderId: string): Promise<UnmatchedLinesWriteResponseDto> {
    try {
      const result = await this.service.undoAcceptance(internalOrderId);
      return { resume: result.resume.status };
    } catch (error) {
      throw toHttp(error, internalOrderId);
    }
  }
}
