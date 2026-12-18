/**
 * Retry Waybill Relay Response DTO (#4464)
 *
 * Response for `POST /shipments/orders/:orderId/retry-tracking`. It lists the
 * shipments that were sent again; what each channel answered is recorded in
 * the order's shipping notice, which the page re-reads.
 *
 * @module apps/api/src/shipping/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  WaybillRelayRetryPathValues,
  type WaybillRelayRetryPath,
  type WaybillRelayRetryResult,
} from '@openlinker/core/shipping';

class RetriedShipmentDto {
  @ApiProperty({ description: 'Internal shipment id (ol_shipment_*)' })
  shipmentId!: string;

  @ApiProperty({
    enum: WaybillRelayRetryPathValues,
    description:
      '`tracking-poll` - the carrier was read again because the poll held the number back; ' +
      '`waybill` - the stored number was sent again under the relay claim.',
  })
  path!: WaybillRelayRetryPath;
}

export class RetryWaybillRelayResponseDto {
  @ApiProperty({
    type: [RetriedShipmentDto],
    description: 'Shipments sent again. Empty when no relay was owed.',
  })
  retried!: RetriedShipmentDto[];

  static fromResult(result: WaybillRelayRetryResult): RetryWaybillRelayResponseDto {
    const dto = new RetryWaybillRelayResponseDto();
    dto.retried = result.retried.map((r) => Object.assign(new RetriedShipmentDto(), r));
    return dto;
  }
}
