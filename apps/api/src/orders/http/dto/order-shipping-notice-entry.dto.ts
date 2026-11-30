/**
 * Order shipping-notice entry DTO (#4385)
 *
 * What one connection answered when OpenLinker told it the order shipped.
 * Read by the order detail page and mapped by the pack bench.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ShippingNoticeStateValues, type ShippingNoticeState } from '@openlinker/core/orders';

export const ShippingNoticeRoleValues = ['source', 'mirror'] as const;
export type ShippingNoticeRole = (typeof ShippingNoticeRoleValues)[number];

export class OrderShippingNoticeEntryDto {
  @ApiProperty({ description: 'The connection that was told (the source channel or a shop copy)' })
  connectionId!: string;

  @ApiProperty({
    enum: ShippingNoticeRoleValues,
    description: 'source = the channel the order came from; mirror = a shop copy of the order',
  })
  role!: ShippingNoticeRole;

  @ApiProperty({
    enum: ShippingNoticeStateValues,
    description:
      'pending = being sent; ok = accepted; rejected = refused or unreachable; retry = every ' +
      'participant failed transiently and OpenLinker will try again on its own; unsupported = the ' +
      'connection cannot take a shipping notice.',
  })
  state!: ShippingNoticeState;

  @ApiProperty({ description: 'When this entry last changed (ISO 8601)' })
  at!: string;

  @ApiPropertyOptional({
    description:
      'Platform error text for a rejection. Returned to admins only; absent for every other role.',
  })
  errorDetail?: string;
}
