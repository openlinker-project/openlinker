/**
 * List Shipments Query DTO
 *
 * Query parameters for GET /shipments. All fields optional.
 *
 * NOTE on coercion: query params arrive as strings. `hasTracking` uses an
 * explicit `@Transform` ('true'/'false' → boolean) — NOT `@Type(() => Boolean)`,
 * which would coerce `"false"` to `true`. Date bounds validate the raw ISO
 * string via `@IsDateString` and are converted to `Date` in the controller —
 * NOT `@Type(() => Date)`, which would hand `@IsDateString` a `Date` object.
 *
 * @module apps/api/src/shipping/http/dto
 */
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ShipmentDirectionValues,
  ShipmentStatusValues,
  ShipmentViewValues,
  ShippingMethodValues,
  type ShipmentDirection,
  type ShipmentStatus,
  type ShipmentView,
  type ShippingMethod,
} from '@openlinker/core/shipping';

export class ListShipmentsQueryDto {
  @ApiPropertyOptional({ description: 'Filter by internal order id (ol_order_*)' })
  @IsOptional()
  @IsString()
  orderId?: string;

  @ApiPropertyOptional({ enum: ShipmentStatusValues, description: 'Filter by shipment status' })
  @IsOptional()
  @IsEnum(ShipmentStatusValues)
  status?: ShipmentStatus;

  @ApiPropertyOptional({
    enum: ShipmentViewValues,
    description:
      'One view of the shipments list (#4664), from the status a row shows: `held` must wait, `failed` any problem, `dispatched` handed over, `in-transit`, `delivered`, `cancelled`, `draft` to send without a label, `generated` to send with one. Every shipment is in exactly one. Unlike `status` it also reads the order.',
  })
  @IsOptional()
  @IsEnum(ShipmentViewValues)
  view?: ShipmentView;

  @ApiPropertyOptional({ description: 'Filter by shipping-provider connection id (UUID)' })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ enum: ShippingMethodValues, description: 'Filter by shipping method' })
  @IsOptional()
  @IsEnum(ShippingMethodValues)
  shippingMethod?: ShippingMethod;

  @ApiPropertyOptional({
    enum: ShipmentDirectionValues,
    description:
      'Filter by direction. Omitted returns both cohorts — deliberate, so a return label is never invisible to the operator (#2373).',
  })
  @IsOptional()
  @IsEnum(ShipmentDirectionValues)
  direction?: ShipmentDirection;

  @ApiPropertyOptional({
    description: 'true → only shipments with a tracking number; false → only those without',
  })
  @IsOptional()
  @Transform(({ value }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  hasTracking?: boolean;

  @ApiPropertyOptional({
    description:
      'true → only shipments a carrier issued (a provider shipment id exists); false → only rows without one. Backs the Processor = carrier filter (#839, #4043); before #4043 the web app sent it and this API refused it as an unknown parameter.',
  })
  @IsOptional()
  @Transform(({ value }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  hasProviderShipmentId?: boolean;

  @ApiPropertyOptional({
    description:
      'true -> only parcels still waiting to be handed to the courier (#831): outbound, carrier-issued, generated or dispatched, not replaced, and in no courier handover yet. Narrows any status or direction filter sent with it (a status outside generated/dispatched, or direction=return, gives none). false applies no filter.',
  })
  @IsOptional()
  @Transform(({ value }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  awaitingHandover?: boolean;

  @ApiPropertyOptional({
    description:
      'true → only shipments whose waybill relay has failed at least OL_WAYBILL_RELAY_FAILURE_ALERT_THRESHOLD times in a row (#2073) — the needs-attention bucket for a relay the marketplace never received. false is accepted and, like omitting the parameter, applies no filter: there is no meaningful "not stuck" cohort to select, since a shipment with no failures and one with two are equally not-escalated.',
  })
  @IsOptional()
  @Transform(({ value }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  waybillRelayStuck?: boolean;

  @ApiPropertyOptional({ description: 'Inclusive lower bound on createdAt (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  createdFrom?: string;

  @ApiPropertyOptional({ description: 'Inclusive upper bound on createdAt (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  createdTo?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100, description: 'Page size' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ default: 0, minimum: 0, description: 'Number of items to skip' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
