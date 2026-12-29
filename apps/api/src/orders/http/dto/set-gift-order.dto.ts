/**
 * Request body for `PATCH /orders/:internalOrderId/gift` (#4368).
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetGiftOrderDto {
  @ApiProperty({
    description:
      'Whether this order is a present. The bench then shows a gift chip and prints a packing slip ' +
      'without prices instead of the invoice. Not the free-item "gift" line.',
  })
  @IsBoolean()
  isGiftOrder!: boolean;
}
