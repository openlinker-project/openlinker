/**
 * Return Refund Payment DTO (#4695)
 *
 * @module apps/api/src/returns/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  ReturnRefundPaymentRetryValues,
  ReturnRefundPaymentStatusValues,
  type ReturnRefundPaymentRetry,
  type ReturnRefundPaymentStatus,
  type ReturnRefundPaymentView,
} from '@openlinker/core/returns';

export class ReturnRefundPaymentDto {
  @ApiProperty({
    enum: ReturnRefundPaymentStatusValues,
    description:
      'State of the payment at the channel, read now. `unreadable`: the channel did not answer. ' +
      '`none`: the channel holds no refund for this return.',
  })
  status!: ReturnRefundPaymentStatus;

  @ApiProperty({
    enum: ReturnRefundPaymentRetryValues,
    description:
      'Whether a declined payment can be tried again. `sent`: a retry was sent and has no result yet.',
  })
  retry!: ReturnRefundPaymentRetry;

  @ApiProperty({ type: String, nullable: true, description: "The channel's id of the refund" })
  providerRefundId!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "The channel's own instant (ISO 8601)" })
  changedAt!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "The channel's own code" })
  declineReason!: string | null;
}

export function toReturnRefundPaymentDto(view: ReturnRefundPaymentView): ReturnRefundPaymentDto {
  return {
    status: view.status,
    retry: view.retry,
    providerRefundId: view.providerRefundId,
    changedAt: view.changedAt?.toISOString() ?? null,
    declineReason: view.declineReason,
  };
}
