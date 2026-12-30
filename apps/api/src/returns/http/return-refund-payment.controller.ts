/**
 * Return Refund Payment Controller (#4695)
 *
 * The payment behind a refund that the channel accepted and pays later: its
 * state, and one more try after the channel declined it. The retry moves money,
 * so it is its own POST and nothing else calls it.
 *
 * @module apps/api/src/returns/http
 */
import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  RETURN_REFUND_PAYMENT_SERVICE_TOKEN,
  type IReturnRefundPaymentService,
} from '@openlinker/core/returns';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReturnRefundPaymentDto, toReturnRefundPaymentDto } from '../dto/return-refund-payment.dto';

@ApiTags('returns')
@Controller('returns')
export class ReturnRefundPaymentController {
  constructor(
    @Inject(RETURN_REFUND_PAYMENT_SERVICE_TOKEN)
    private readonly payments: IReturnRefundPaymentService
  ) {}

  @Get(':returnId/refund-payment')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: "The state of the refund's payment at the channel",
    description: 'Asks the channel now. Changes nothing.',
  })
  @ApiResponse({ status: 200, type: ReturnRefundPaymentDto })
  @ApiResponse({ status: 404, description: 'No such return' })
  async read(@Param('returnId') returnId: string): Promise<ReturnRefundPaymentDto> {
    return toReturnRefundPaymentDto(await this.payments.getRefundPayment(returnId));
  }

  @Post(':returnId/refund-payment/retry')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Ask the channel to try a declined refund payment again',
    description:
      'Moves money. Sent only when the channel reports the payment as declined now, and at most once per decline.',
  })
  @ApiResponse({ status: 202, type: ReturnRefundPaymentDto })
  @ApiResponse({ status: 404, description: 'No such return' })
  @ApiResponse({ status: 409, description: 'Nothing was sent; `reason` says why' })
  @ApiResponse({
    status: 422,
    description: 'The channel refused and did nothing; `providerMessage` carries its words',
  })
  @ApiResponse({ status: 502, description: 'The answer got lost. The channel may have paid' })
  async retry(
    @Param('returnId') returnId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReturnRefundPaymentDto> {
    return toReturnRefundPaymentDto(await this.payments.retryRefundPayment(returnId, user.id));
  }
}
