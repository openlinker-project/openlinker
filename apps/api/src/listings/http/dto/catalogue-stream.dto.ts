/**
 * Catalogue Stream DTOs (#4710)
 *
 * @module apps/api/src/listings/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  CatalogueStreamBlockerValues,
  type CatalogueStreamBlocker,
} from '@openlinker/core/listings';
import {
  CatalogueStreamStatusValues,
  type CatalogueStreamStatus,
} from '@openlinker/core/identifier-mapping';

export class CatalogueStreamCountsDto {
  @ApiProperty({ description: 'Live variants of the master catalogue' })
  total!: number;

  @ApiProperty({ description: 'In the shop with the content last sent' })
  sent!: number;

  @ApiProperty({ description: 'Not sent yet, or a publish has no answer yet' })
  waiting!: number;

  @ApiProperty({ description: 'The shop or OpenLinker refused them' })
  refused!: number;
}

export class CatalogueStreamErrorDto {
  @ApiProperty({ type: String, nullable: true })
  field!: string | null;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class CatalogueStreamRefusalDto {
  @ApiProperty()
  productId!: string;

  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  productName!: string;

  @ApiProperty({ type: String, nullable: true })
  sku!: string | null;

  @ApiProperty({ type: [CatalogueStreamErrorDto] })
  errors!: CatalogueStreamErrorDto[];

  @ApiProperty()
  refusedAt!: string;
}

export class CatalogueStreamOverviewDto {
  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ enum: CatalogueStreamStatusValues, description: 'The state a new product gets' })
  status!: CatalogueStreamStatus;

  @ApiProperty({
    enum: CatalogueStreamBlockerValues,
    nullable: true,
    description: 'Why the stream cannot run on this connection, or null',
  })
  blocker!: CatalogueStreamBlocker | null;

  @ApiProperty({ type: CatalogueStreamCountsDto })
  counts!: CatalogueStreamCountsDto;

  @ApiProperty({ type: [CatalogueStreamRefusalDto], description: 'Newest first, at most 50' })
  refusals!: CatalogueStreamRefusalDto[];
}

export class CatalogueStreamResendResponseDto {
  @ApiProperty({ description: 'Variants the next run sends again' })
  marked!: number;
}

export class CatalogueStreamAttentionDto {
  @ApiProperty()
  connectionId!: string;

  @ApiProperty()
  connectionName!: string;

  @ApiProperty()
  refused!: number;

  @ApiProperty({ description: 'When the newest of them was refused' })
  lastRefusedAt!: string;
}
