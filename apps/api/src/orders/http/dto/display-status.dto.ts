/**
 * Display Status DTO (#4662)
 *
 * The one status an operator reads, as codes. A client picks words for them and
 * derives nothing. Shared by the order and the shipment responses.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  DisplayStatusKindValues,
  DisplayStatusReasonValues,
  type DisplayStatusKind,
  type DisplayStatusReason,
} from '@openlinker/core/orders';

export class DisplayStatusDto {
  @ApiProperty({
    enum: DisplayStatusKindValues,
    description:
      '`todo` to send, `sent`, `done` delivered, `hold` must wait, `bad` a problem, `off` cancelled.',
  })
  kind!: DisplayStatusKind;

  @ApiProperty({ enum: DisplayStatusReasonValues, description: 'Why, and so what to do next.' })
  reason!: DisplayStatusReason;
}
