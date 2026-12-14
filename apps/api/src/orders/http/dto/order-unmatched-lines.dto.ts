/**
 * Order Unmatched Lines DTOs (#4461)
 *
 * The read and the three writes of `orders/:internalOrderId/unmatched-lines`.
 * The actor is never taken from a body: it is stamped from `@CurrentUser()`.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class UnmatchedOrderLineDto {
  @ApiProperty() lineId!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: String, nullable: true }) sku!: string | null;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: String, nullable: true, description: "The channel's offer id." })
  externalOfferId!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The rate code the channel reported for the line; null when it reported none.',
  })
  channelTaxRate!: string | null;
}

export class UnmatchedLineAcceptanceDto {
  @ApiProperty() lineId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The operator's rate code; null means the channel's rate is used.",
  })
  taxRate!: string | null;
  @ApiProperty({ type: String, nullable: true }) acceptedByUserId!: string | null;
  @ApiProperty() acceptedAt!: string;
}

export class UnmatchedLinesResponseDto {
  @ApiProperty({
    type: [UnmatchedOrderLineDto],
    description: 'Lines that resolve to no catalogue product. Empty unless the order is awaiting_mapping.',
  })
  lines!: UnmatchedOrderLineDto[];

  @ApiProperty({
    type: [UnmatchedLineAcceptanceDto],
    description: 'Lines an operator chose to process without a product.',
  })
  acceptances!: UnmatchedLineAcceptanceDto[];
}

export class MatchUnmatchedOfferRequestDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) lineId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) variantId!: string;
}

export class AcceptUnmatchedLineRequestDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) lineId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Required when the channel reported no rate for the line (`23`, `8`, `5`, `0`, `zw`, ...).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  taxRate?: string | null;
}

export class AcceptUnmatchedLinesRequestDto {
  @ApiProperty({ type: [AcceptUnmatchedLineRequestDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  // A repeated line id would put two rows with one key in a single upsert, which Postgres refuses.
  @ArrayUnique((line: AcceptUnmatchedLineRequestDto) => line.lineId)
  @ValidateNested({ each: true })
  @Type(() => AcceptUnmatchedLineRequestDto)
  lines!: AcceptUnmatchedLineRequestDto[];
}

export class UnmatchedLinesWriteResponseDto {
  @ApiProperty({
    enum: ['enqueued', 'skipped', 'failed'],
    description: "Outcome of re-syncing the order from its source; the decision is saved either way.",
  })
  resume!: 'enqueued' | 'skipped' | 'failed';

  @ApiPropertyOptional({ description: 'Other waiting orders from the same offer that were re-synced.' })
  otherOrdersEnqueued?: number;
}
