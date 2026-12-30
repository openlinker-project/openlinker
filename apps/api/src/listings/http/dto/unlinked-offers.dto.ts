/**
 * Unlinked Offers DTOs (#4749)
 *
 * @module apps/api/src/listings/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  OfferPublicationStatusValues,
  UnlinkedOfferReasonValues,
  type OfferPublicationStatus,
  type UnlinkedOfferReason,
} from '@openlinker/core/listings';

export class CountUnlinkedOffersQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ enum: UnlinkedOfferReasonValues })
  @IsOptional()
  @IsIn(UnlinkedOfferReasonValues)
  reason?: UnlinkedOfferReason;

  @ApiPropertyOptional({ description: 'Matches the offer number, name, SKU, EAN or GTIN.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ default: false, description: 'Include offers that ended on the channel.' })
  @IsOptional()
  @Transform(({ value }): unknown => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  includeEnded?: boolean;
}

export class ListUnlinkedOffersQueryDto extends CountUnlinkedOffersQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class UnlinkedOfferDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  connectionId!: string;

  @ApiProperty()
  externalOfferId!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The seller SKU of the offer: its SKU, or its signature on the channel.',
  })
  sku!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The EAN of the offer, or its GTIN.' })
  barcode!: string | null;

  @ApiProperty({ enum: OfferPublicationStatusValues, nullable: true })
  publicationStatus!: OfferPublicationStatus | null;

  @ApiProperty({ enum: UnlinkedOfferReasonValues })
  reason!: UnlinkedOfferReason;

  @ApiProperty({ format: 'date-time' })
  firstSeenAt!: string;

  @ApiProperty({ format: 'date-time' })
  lastSeenAt!: string;
}

export class PaginatedUnlinkedOffersResponseDto {
  @ApiProperty({ type: [UnlinkedOfferDto] })
  items!: UnlinkedOfferDto[];

  @ApiProperty()
  total!: number;
}

export class UnlinkedOffersCountResponseDto {
  @ApiProperty()
  total!: number;
}

export class LinkOfferRequestDto {
  @ApiProperty({ description: 'Internal OL variant id of the product the offer sells.' })
  @IsString()
  @IsNotEmpty()
  variantId!: string;
}

export class LinkOfferResponseDto {
  @ApiProperty({ description: 'Orders that waited for this offer and were started again.' })
  ordersEnqueued!: number;
}
