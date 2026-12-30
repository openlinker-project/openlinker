/**
 * Order shipping-notice entry DTO (#4385)
 *
 * What one connection answered when OpenLinker told it the order shipped.
 * Read by the order detail page and mapped by the pack bench.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  OrderWritebackWarningValues,
  ShippingNoticeStateValues,
  type OrderWritebackWarning,
  type ShippingNoticeState,
} from '@openlinker/core/orders';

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
      'connection cannot take a shipping notice. A channel that finds the parcel by itself, from the ' +
      'label, is told nothing and gets one of these instead: awaiting-link = it does not show the ' +
      'parcel yet; linked = it shows the parcel; not-linked = it still does not show it.',
  })
  state!: ShippingNoticeState;

  @ApiProperty({ description: 'When this entry last changed (ISO 8601)' })
  at!: string;

  @ApiPropertyOptional({
    description:
      'Platform error text for a rejection. Returned to admins only; absent for every other role.',
  })
  errorDetail?: string;

  @ApiPropertyOptional({
    description:
      'Only on `rejected`: the HTTP status when the channel refused access (401 or 403), read ' +
      'from the stored answer. Returned to every role, unlike `errorDetail`, so the page can say ' +
      'the channel refused access without showing the platform text (#4464).',
  })
  accessDeniedStatus?: number;

  @ApiPropertyOptional({
    enum: OrderWritebackWarningValues,
    description:
      'Only on `ok`: the channel took the notice but still lacks part of it. carrier-not-mapped = the ' +
      'tracking number sits under a generic carrier with no tracking link (map the delivery method); ' +
      'tracking-not-recorded = the status moved but the channel had nowhere to put the number; ' +
      'status-not-changed = the number landed but the configured shipped status could not be set.',
  })
  warning?: OrderWritebackWarning;
}
