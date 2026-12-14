/**
 * Buyer messages request DTOs (#3608)
 *
 * @module apps/api/src/buyer-messages/http/dto
 */
import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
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
import { BuyerInboxFilterValues, type BuyerInboxFilter } from '@openlinker/core/buyer-messages';

export class BuyerInboxQueryDto {
  @ApiPropertyOptional({ enum: BuyerInboxFilterValues, default: 'all' })
  @IsOptional()
  @IsIn(BuyerInboxFilterValues)
  filter?: BuyerInboxFilter;

  @ApiPropertyOptional({ description: 'Only threads of this connection.' })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ default: 50, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class BuyerReplyBodyDto {
  @ApiProperty({
    description: "The reply text. The channel declares the limit (see the thread's replyLimits).",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  text!: string;
}

export class OrderMessageTypeBodyDto {
  @ApiProperty({
    description: "The channel's own id of the message type, from the order contact view.",
  })
  @IsString()
  @IsNotEmpty()
  typeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;

  @ApiPropertyOptional({ description: 'Coverage start date (ISO), for types that need it.' })
  @IsOptional()
  @IsString()
  coverageStartDate?: string;

  @ApiPropertyOptional({ description: 'Coverage end date (ISO), for types that need it.' })
  @IsOptional()
  @IsString()
  coverageEndDate?: string;
}

export class OrderCustomerNoteBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  text!: string;
}
