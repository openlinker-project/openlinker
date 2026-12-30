/**
 * Return Complaints Controller (#4624 E4)
 *
 * Answers a complaint: whether the item must come back, then the decision. For
 * a channel complaint the answer goes to the channel first (Allegro claims);
 * the channel's refusal comes back as 422 with its own words.
 *
 * @module apps/api/src/returns/http
 */
import { Body, Controller, Get, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ORDER_RECORD_SERVICE_TOKEN, type IOrderRecordService } from '@openlinker/core/orders';
import {
  RETURN_COMPLAINT_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  type IReturnComplaintService,
  type IReturnsService,
  type ReturnRecord,
} from '@openlinker/core/returns';
import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { ReturnComplaintDto } from '../dto/return-response.dto';
import {
  AnswerComplaintItemReturnDto,
  ComplaintRejectReasonsDto,
  DecideComplaintDto,
} from '../dto/return-write.dto';
import { complaintConnections, toComplaintDto } from './returns.controller';

@ApiTags('returns')
@Controller('returns')
export class ReturnComplaintsController {
  constructor(
    @Inject(RETURN_COMPLAINT_SERVICE_TOKEN)
    private readonly complaints: IReturnComplaintService,
    @Inject(RETURNS_SERVICE_TOKEN)
    private readonly returns: IReturnsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService
  ) {}

  @Post(':returnId/complaint/item-return')
  @Roles('admin', 'operator')
  @ApiOperation({ summary: 'Say whether the complaint item must come back' })
  @ApiResponse({ status: 201, type: ReturnComplaintDto })
  @ApiResponse({ status: 409, description: 'Not a complaint, an orphan, or already decided' })
  @ApiResponse({
    status: 422,
    description: 'The channel refused; `providerMessage` carries its words',
  })
  async answerItemReturn(
    @Param('returnId') returnId: string,
    @Body() dto: AnswerComplaintItemReturnDto
  ): Promise<ReturnComplaintDto | null> {
    return this.toDto(
      await this.complaints.answerItemReturn({
        returnId,
        itemReturn: dto.itemReturn,
        message: dto.message,
      })
    );
  }

  @Post(':returnId/complaint/decision')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Decide a complaint',
    description: 'A decision is made once: a second one answers 409. The channel gets it first.',
  })
  @ApiResponse({ status: 201, type: ReturnComplaintDto })
  @ApiResponse({
    status: 400,
    description:
      "A partial refund without its amount, or in a currency other than the order's (or with no currency known)",
  })
  @ApiResponse({ status: 409, description: 'Not a complaint, an orphan, or already decided' })
  @ApiResponse({
    status: 422,
    description: 'The channel refused; `providerMessage` carries its words',
  })
  async decide(
    @Param('returnId') returnId: string,
    @Body() dto: DecideComplaintDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReturnComplaintDto | null> {
    const currency = dto.partialRefundAmount
      ? await this.partialRefundCurrency(returnId, dto.partialRefundCurrency)
      : null;
    return this.toDto(
      await this.complaints.decide({
        returnId,
        decision: dto.decision,
        message: dto.message,
        ...(dto.partialRefundAmount && currency !== null
          ? { partialRefund: { amount: dto.partialRefundAmount, currency } }
          : {}),
        ...(dto.rejectReason ? { rejectReason: dto.rejectReason } : {}),
        // From the verified token, never the body, so the audit names who decided.
        actorUserId: user.id,
      })
    );
  }

  /**
   * The order's own currency is the truth for money sent to a channel: a
   * guessed one (the old 'PLN' default) refunds the wrong amount on any other
   * order. The body may only repeat it, or stand in when the order has none.
   */
  private async partialRefundCurrency(
    returnId: string,
    requested: string | undefined
  ): Promise<string> {
    const refuse = (reason: string): never => {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'RETURN_COMPLAINT_REFUSED',
        `Partial refund refused: ${reason}`,
        {
          reason,
        }
      );
    };
    const record = await this.returns.getReturn(returnId);
    if (record === null) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'RETURN_NOT_FOUND',
        `Return ${returnId} not found`,
        { returnId }
      );
    }
    const order =
      record.internalOrderId === null
        ? null
        : await this.orderRecords.getOrderRecord(record.internalOrderId);
    const orderCurrency = order?.currency ?? null;
    if (orderCurrency !== null && requested !== undefined && requested !== orderCurrency) {
      return refuse('partial-refund-currency-mismatch');
    }
    return orderCurrency ?? requested ?? refuse('partial-refund-currency-unknown');
  }

  @Get(':returnId/complaint/reject-reasons')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: "The channel's own reasons for rejecting this complaint" })
  @ApiResponse({ status: 200, type: ComplaintRejectReasonsDto })
  async rejectReasons(@Param('returnId') returnId: string): Promise<ComplaintRejectReasonsDto> {
    const [reasons, choices] = await Promise.all([
      this.complaints.rejectReasons(returnId),
      this.complaints.rejectReasonChoices(returnId),
    ]);
    return { reasons: [...reasons], choices: [...choices] };
  }

  private async toDto(record: ReturnRecord): Promise<ReturnComplaintDto | null> {
    return toComplaintDto(
      record,
      await this.returns.findConnectionsWithoutItemReturn(complaintConnections([record]))
    );
  }
}
