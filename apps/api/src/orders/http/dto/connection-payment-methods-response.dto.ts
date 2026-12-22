/**
 * Connection payment methods response DTO (#3774)
 *
 * Wire shape of `GET /connections/:connectionId/payment-methods/observed`.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { PaymentMethodResolutionValues, PaymentMethodValues } from '@openlinker/core/orders';
import type { PaymentMethod, PaymentMethodResolution } from '@openlinker/core/orders';
import { IsIn, IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import {
  PaymentMethodMapSupportValues,
  type AllPaymentMethodsView,
  type ConnectionPaymentMethodsView,
  type PaymentMethodMapEntryResult,
  type PaymentMethodMapSupport,
} from '../../application/types/connection-payment-methods.types';

export class ObservedPaymentMethodItemDto {
  @ApiProperty({ description: 'Native payment identifier, trimmed and lower-cased.' })
  sourcePaymentMethod!: string;

  @ApiProperty({ description: 'Orders carrying it inside the window.' })
  orderCount!: number;

  @ApiProperty({ type: String, format: 'date-time', description: 'Newest order carrying it.' })
  lastSeenAt!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The name the source shows for it (from the orders, else the connection payment list). ' +
      'Null when there is none; display only, never a key.',
  })
  label!: string | null;

  @ApiProperty({ description: 'Orders still `unknown` that mapping it would fill now.' })
  waitingCount!: number;

  @ApiProperty({
    enum: PaymentMethodValues,
    nullable: true,
    description: 'What the platform itself says. Null unless `mapSupport` is `supported`.',
  })
  platformMethod!: PaymentMethod | null;

  @ApiProperty({
    enum: PaymentMethodValues,
    nullable: true,
    description: "What the operator's map says. Null unless supported and mapped.",
  })
  operatorMethod!: PaymentMethod | null;

  @ApiProperty({
    enum: PaymentMethodValues,
    nullable: true,
    description: 'What ingestion would write. Null unless `mapSupport` is `supported`.',
  })
  resolvedMethod!: PaymentMethod | null;

  @ApiProperty({
    enum: PaymentMethodResolutionValues,
    nullable: true,
    description: 'Who decided `resolvedMethod`. Null unless `mapSupport` is `supported`.',
  })
  resolvedBy!: PaymentMethodResolution | null;
}

export class ConnectionPaymentMethodsResponseDto {
  @ApiProperty({
    enum: PaymentMethodMapSupportValues,
    description:
      '`supported` - the integration honours the map. `unsupported` - it ignores it. ' +
      '`unknown` - the connection could not be asked; not the same as unsupported.',
  })
  mapSupport!: PaymentMethodMapSupport;

  @ApiProperty({ description: 'Look-back window the observed identifiers cover, in days.' })
  windowDays!: number;

  @ApiProperty({ type: [ObservedPaymentMethodItemDto] })
  items!: ObservedPaymentMethodItemDto[];
}

export class PaymentMethodMapSupportResponseDto {
  @ApiProperty({
    enum: PaymentMethodMapSupportValues,
    description: 'Same meaning as `mapSupport` on the observed read.',
  })
  mapSupport!: PaymentMethodMapSupport;
}

export function toConnectionPaymentMethodsDto(
  view: ConnectionPaymentMethodsView
): ConnectionPaymentMethodsResponseDto {
  return {
    mapSupport: view.mapSupport,
    windowDays: view.windowDays,
    items: view.items.map((item) => ({
      ...item,
      lastSeenAt: item.lastSeenAt.toISOString(),
    })),
  };
}

export class ConnectionPaymentMethodsGroupDto extends ConnectionPaymentMethodsResponseDto {
  @ApiProperty()
  connectionId!: string;

  @ApiProperty()
  connectionName!: string;

  @ApiProperty()
  platformType!: string;
}

export class AllPaymentMethodsResponseDto {
  @ApiProperty({ description: 'Look-back window the observed identifiers cover, in days.' })
  windowDays!: number;

  @ApiProperty({ type: [ConnectionPaymentMethodsGroupDto] })
  connections!: ConnectionPaymentMethodsGroupDto[];
}

export function toAllPaymentMethodsDto(view: AllPaymentMethodsView): AllPaymentMethodsResponseDto {
  return {
    windowDays: view.windowDays,
    connections: view.connections.map((group) => ({
      ...toConnectionPaymentMethodsDto(group),
      connectionId: group.connectionId,
      connectionName: group.connectionName,
      platformType: group.platformType,
    })),
  };
}

const MAPPABLE_PAYMENT_METHODS = PaymentMethodValues.filter((method) => method !== 'unknown');

export class SetPaymentMethodMapEntryDto {
  @ApiProperty({ description: 'The native payment identifier, as the discovery read reports it.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  sourcePaymentMethod!: string;

  @ApiProperty({
    enum: MAPPABLE_PAYMENT_METHODS,
    nullable: true,
    description: 'What it means. `null` removes the entry, so the platform answer stands again.',
  })
  @ValidateIf((_dto, value) => value !== null)
  @IsIn(MAPPABLE_PAYMENT_METHODS)
  method!: PaymentMethod | null;
}

export class PaymentMethodMapEntryResponseDto {
  @ApiProperty({ description: 'Normalised identifier the entry is stored under.' })
  sourcePaymentMethod!: string;

  @ApiProperty({ enum: MAPPABLE_PAYMENT_METHODS, nullable: true })
  method!: PaymentMethod | null;

  @ApiProperty({
    description:
      'Orders already waiting on this identifier that the entry filled now. Only orders with ' +
      'no courier label and no sales document; the rest keep their method.',
  })
  filledOrders!: number;
}

export function toPaymentMethodMapEntryDto(
  result: PaymentMethodMapEntryResult
): PaymentMethodMapEntryResponseDto {
  return { ...result };
}
