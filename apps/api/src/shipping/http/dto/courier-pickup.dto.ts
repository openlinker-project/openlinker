/**
 * Courier Pickup DTOs (#831)
 *
 * Request and response shapes for `/courier-pickups`.
 *
 * @module apps/api/src/shipping/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import {
  CourierPickupStatusValues,
  type CourierPickup,
  type CourierPickupStatus,
  type PickupCapabilities,
  type PickupWindow,
} from '@openlinker/core/shipping';

const MAX_PICKUP_PARCELS = 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

export class PickupWindowDto implements PickupWindow {
  @ApiProperty({ example: '2026-12-15' }) @Matches(DATE) date!: string;
  @ApiProperty({ example: '10:00' }) @Matches(TIME) from!: string;
  @ApiProperty({ example: '14:00' }) @Matches(TIME) to!: string;
}

export class PickupBatchDto {
  @ApiProperty() @IsUUID() connectionId!: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: MAX_PICKUP_PARCELS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PICKUP_PARCELS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  shipmentIds!: string[];

  @ApiPropertyOptional({ description: 'YYYY-MM-DD; omitted = the carrier\'s earliest day.' })
  @IsOptional()
  @Matches(DATE)
  readyDate?: string;
}

export class BookCourierPickupDto extends PickupBatchDto {
  @ApiPropertyOptional({ type: PickupWindowDto, description: 'Required when the carrier proposes windows.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PickupWindowDto)
  window?: PickupWindowDto;
}

export class CourierPickupConnectionQueryDto {
  @ApiProperty() @IsUUID() connectionId!: string;
}

export class ListCourierPickupsQueryDto extends CourierPickupConnectionQueryDto {
  @ApiPropertyOptional({ description: 'Inclusive lower bound on createdAt (ISO-8601). Default: last 24 hours.' })
  @IsOptional()
  @IsDateString()
  since?: string;
}

export class PickupCapabilitiesResponseDto implements PickupCapabilities {
  @ApiProperty() canBook!: boolean;
  @ApiProperty({ description: 'False = the carrier picks the time itself.' }) proposesWindows!: boolean;
  @ApiProperty() canCancel!: boolean;
}

export class CourierPickupResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() connectionId!: string;
  @ApiProperty({ type: String, nullable: true }) carrier!: string | null;
  @ApiProperty({ enum: CourierPickupStatusValues }) status!: CourierPickupStatus;
  @ApiProperty({ type: [String] }) shipmentIds!: string[];
  @ApiProperty({ type: PickupWindowDto, nullable: true }) window!: PickupWindow | null;
  @ApiProperty({ type: String, nullable: true, description: 'The number the courier company uses.' })
  carrierPickupReference!: string | null;
  @ApiProperty({ type: String, nullable: true }) providerCode!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The carrier\'s message for a refusal or failure.' })
  errorMessage!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;

  static fromDomain(pickup: CourierPickup): CourierPickupResponseDto {
    return {
      id: pickup.id,
      connectionId: pickup.connectionId,
      carrier: pickup.carrier,
      status: pickup.status,
      shipmentIds: [...pickup.shipmentIds],
      window: pickup.window,
      carrierPickupReference: pickup.carrierPickupReference,
      providerCode: pickup.providerCode,
      errorMessage: pickup.errorMessage,
      createdAt: pickup.createdAt.toISOString(),
      updatedAt: pickup.updatedAt.toISOString(),
    };
  }
}
