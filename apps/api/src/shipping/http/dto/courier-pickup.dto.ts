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
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  CourierPickupStatusValues,
  MAX_PICKUP_PARCELS,
  type CourierPickup,
  type CourierPickupStatus,
  type PickupAddress,
  type PickupCapabilities,
  type PickupWindow,
  type PickupWindowsAnswer,
} from '@openlinker/core/shipping';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

export class PickupWindowDto implements PickupWindow {
  @ApiProperty({ example: '2026-12-15' }) @Matches(DATE) date!: string;
  @ApiProperty({ example: '10:00' }) @Matches(TIME) from!: string;
  @ApiProperty({ example: '14:00' }) @Matches(TIME) to!: string;
}

export class PickupWindowsResponseDto implements PickupWindowsAnswer {
  @ApiProperty({ type: [PickupWindowDto] }) windows!: PickupWindowDto[];
  @ApiProperty({
    description: 'True when the carrier gave no window for the day but books the day alone and sets the hour.',
  })
  dayOnly!: boolean;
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

  @ApiPropertyOptional({
    description: 'A phone the courier calls; sent only to a carrier that takes one (acceptsPhone).',
    maxLength: 20,
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'contactPhone must be a phone number' })
  contactPhone?: string;

  @ApiPropertyOptional({
    description: 'A note the courier reads; sent only to a carrier that takes one (acceptsNote).',
    maxLength: 150,
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  note?: string;
}

export class CourierPickupConnectionQueryDto {
  @ApiProperty() @IsUUID() connectionId!: string;
}

export class PickupCapabilitiesQueryDto extends CourierPickupConnectionQueryDto {
  @ApiPropertyOptional({ description: 'Carrier of the parcels, so the answer can say whether a protocol will come for them.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  carrier?: string;
}

export class ListCourierPickupsQueryDto extends CourierPickupConnectionQueryDto {
  @ApiPropertyOptional({ description: 'Inclusive lower bound on createdAt (ISO-8601). Default: last 24 hours.' })
  @IsOptional()
  @IsDateString()
  since?: string;
}

export class PickupAddressDto implements PickupAddress {
  @ApiProperty({ type: String, nullable: true, description: 'Company or person on the sender address.' })
  name!: string | null;
  @ApiProperty({ description: 'One line, house and flat numbers included.' }) street!: string;
  @ApiProperty() postalCode!: string;
  @ApiProperty() city!: string;
  @ApiProperty() countryCode!: string;
}

export class PickupCapabilitiesResponseDto implements PickupCapabilities {
  @ApiProperty() canBook!: boolean;
  @ApiProperty({ description: 'False = the carrier picks the time itself.' }) proposesWindows!: boolean;
  @ApiProperty() canCancel!: boolean;
  @ApiProperty({ description: 'False when only a booking still waiting at the carrier can be called off.' })
  canCancelConfirmed!: boolean;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'Whether the handover will bring a protocol for these parcels; null = not known before it.',
  })
  issuesProtocol!: boolean | null;
  @ApiProperty({
    type: [String],
    description: 'Shipping methods whose parcels the seller drops off at a locker or point: no courier, no protocol.',
  })
  dropOffMethods!: string[];
  @ApiProperty({
    type: PickupAddressDto,
    nullable: true,
    description: "Where the courier comes, from the connection's settings; null when they lack it.",
  })
  pickupAddress!: PickupAddress | null;
  @ApiProperty({ description: 'Whether a phone for the courier reaches the carrier.' })
  acceptsPhone!: boolean;
  @ApiProperty({ description: 'Whether a note for the courier reaches the carrier.' })
  acceptsNote!: boolean;
  @ApiProperty({
    description:
      'Whether a booking with no carrier answer can be sent again. False: the carrier does not dedupe a resend, ' +
      'so the operator checks its panel before dropping the booking.',
  })
  canRetryBooking!: boolean;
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
  @ApiProperty({
    type: [String],
    description: 'The parcels the carrier named when it refused; empty when it named none.',
  })
  rejectedShipmentIds!: string[];

  @ApiProperty({
    type: [String],
    description:
      'The parcels this booking still holds: fewer than shipmentIds once some were released (left behind at a handover, or refused by the carrier).',
  })
  activeShipmentIds!: string[];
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
      rejectedShipmentIds: [...pickup.rejectedShipmentIds],
      activeShipmentIds: [...pickup.activeShipmentIds],
      createdAt: pickup.createdAt.toISOString(),
      updatedAt: pickup.updatedAt.toISOString(),
    };
  }
}
