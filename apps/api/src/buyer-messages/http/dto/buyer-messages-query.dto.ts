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
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import {
  BuyerInboxFilterValues,
  ORDER_EMAIL_SUBJECT_MAX,
  ORDER_EMAIL_TEXT_MAX,
  type BuyerInboxFilter,
} from '@openlinker/core/buyer-messages';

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

/** The coverage end is on or after its start (both are ISO dates, compared as instants). */
@ValidatorConstraint({ name: 'coverageEndNotBeforeStart', async: false })
class CoverageEndNotBeforeStart implements ValidatorConstraintInterface {
  validate(end: unknown, args: ValidationArguments): boolean {
    const start = (args.object as OrderMessageTypeBodyDto).coverageStartDate;
    const [from, to] = [Date.parse(String(start)), Date.parse(String(end))];
    // A missing or unreadable date is the ISO check's error, not this one's.
    if (Number.isNaN(from) || Number.isNaN(to)) return true;
    return from <= to;
  }

  defaultMessage(): string {
    return 'coverageEndDate must not be before coverageStartDate';
  }
}

const hasCoverage = (o: OrderMessageTypeBodyDto): boolean =>
  o.coverageStartDate !== undefined || o.coverageEndDate !== undefined;

export class OrderMessageTypeBodyDto {
  @ApiProperty({
    description: "The channel's own id of the message type, from the order contact view.",
  })
  @IsString()
  @IsNotEmpty()
  // The id goes into an outbound URL path; channel ids are short camelCase words.
  @MaxLength(100)
  typeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;

  @ApiPropertyOptional({
    description: 'Coverage start date (ISO 8601), for types that need it. Given together with the end.',
  })
  @ValidateIf(hasCoverage)
  @IsISO8601({ strict: true })
  coverageStartDate?: string;

  @ApiPropertyOptional({
    description: 'Coverage end date (ISO 8601), on or after the start. Given together with the start.',
  })
  @ValidateIf(hasCoverage)
  @IsISO8601({ strict: true })
  @Validate(CoverageEndNotBeforeStart)
  coverageEndDate?: string;
}

export class OrderCustomerNoteBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  text!: string;
}

export class OrderEmailBodyDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Made by the client for one press of "Send". A repeated request with the same id never sends a second email.',
  })
  @IsUUID()
  requestId!: string;

  @ApiProperty({ maxLength: ORDER_EMAIL_SUBJECT_MAX, description: 'One line.' })
  @IsString()
  @Matches(/\S/)
  // A line break in a subject starts a new mail header.
  @Matches(/^[^\r\n]*$/)
  @MaxLength(ORDER_EMAIL_SUBJECT_MAX)
  subject!: string;

  @ApiProperty({ maxLength: ORDER_EMAIL_TEXT_MAX, description: 'Plain text.' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(ORDER_EMAIL_TEXT_MAX)
  text!: string;
}
