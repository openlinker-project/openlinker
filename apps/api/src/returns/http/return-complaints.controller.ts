/**
 * Return Complaints Controller (#4624 E4)
 *
 * Answers a complaint: whether the item must come back, then the decision. For
 * a channel complaint the answer goes to the channel first (Allegro claims);
 * the channel's refusal comes back as 422 with its own words.
 *
 * @module apps/api/src/returns/http
 */
import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  RETURN_COMPLAINT_SERVICE_TOKEN,
  type IReturnComplaintService,
} from '@openlinker/core/returns';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReturnComplaintDto } from '../dto/return-response.dto';
import {
  AnswerComplaintItemReturnDto,
  ComplaintRejectReasonsDto,
  DecideComplaintDto,
} from '../dto/return-write.dto';
import { toComplaintDto } from './returns.controller';

@ApiTags('returns')
@Controller('returns')
export class ReturnComplaintsController {
  constructor(
    @Inject(RETURN_COMPLAINT_SERVICE_TOKEN)
    private readonly complaints: IReturnComplaintService,
  ) {}

  @Post(':returnId/complaint/item-return')
  @Roles('admin', 'operator')
  @ApiOperation({ summary: 'Say whether the complaint item must come back' })
  @ApiResponse({ status: 201, type: ReturnComplaintDto })
  @ApiResponse({ status: 409, description: 'Not a complaint, an orphan, or already decided' })
  @ApiResponse({ status: 422, description: "The channel refused; `providerMessage` carries its words" })
  async answerItemReturn(
    @Param('returnId') returnId: string,
    @Body() dto: AnswerComplaintItemReturnDto,
  ): Promise<ReturnComplaintDto | null> {
    return toComplaintDto(
      await this.complaints.answerItemReturn({ returnId, itemReturn: dto.itemReturn, message: dto.message }),
    );
  }

  @Post(':returnId/complaint/decision')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Decide a complaint',
    description: 'A decision is made once: a second one answers 409. The channel gets it first.',
  })
  @ApiResponse({ status: 201, type: ReturnComplaintDto })
  @ApiResponse({ status: 400, description: 'A partial refund without its amount' })
  @ApiResponse({ status: 409, description: 'Not a complaint, an orphan, or already decided' })
  @ApiResponse({ status: 422, description: "The channel refused; `providerMessage` carries its words" })
  async decide(
    @Param('returnId') returnId: string,
    @Body() dto: DecideComplaintDto,
  ): Promise<ReturnComplaintDto | null> {
    return toComplaintDto(
      await this.complaints.decide({
        returnId,
        decision: dto.decision,
        message: dto.message,
        ...(dto.partialRefundAmount
          ? { partialRefund: { amount: dto.partialRefundAmount, currency: dto.partialRefundCurrency ?? 'PLN' } }
          : {}),
        ...(dto.rejectReason ? { rejectReason: dto.rejectReason } : {}),
      }),
    );
  }

  @Get(':returnId/complaint/reject-reasons')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: "The channel's own reasons for rejecting this complaint" })
  @ApiResponse({ status: 200, type: ComplaintRejectReasonsDto })
  async rejectReasons(@Param('returnId') returnId: string): Promise<ComplaintRejectReasonsDto> {
    return { reasons: [...(await this.complaints.rejectReasons(returnId))] };
  }
}
