/**
 * Sales-Document Order Check Query DTO (#4489)
 *
 * The filters of `GET /sales-documents/order-check`, every one optional and
 * ANDed. Amounts arrive as decimal strings (the FE sends them verbatim from
 * the URL) and are validated here, at the boundary, before they reach SQL.
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import {
  PaymentMethodValues,
  SalesDocumentFactFilterValues,
  SalesDocumentOrderCheckTabValues,
  type PaymentMethod,
  type SalesDocumentFactFilter,
  type SalesDocumentOrderCheckTab,
} from '@openlinker/core/orders';

const DECIMAL_AMOUNT = /^\d{1,12}(\.\d{1,4})?$/;

export class SalesDocumentOrderCheckQueryDto {
  @ApiPropertyOptional({ enum: SalesDocumentOrderCheckTabValues, default: 'waiting' })
  @IsOptional()
  @IsIn(SalesDocumentOrderCheckTabValues)
  tab?: SalesDocumentOrderCheckTab;

  @ApiPropertyOptional({ description: 'ISO 3166-1 alpha-2 delivery country.' })
  @IsOptional()
  @Matches(/^[A-Za-z]{2}$/)
  country?: string;

  // The column is `uuid`: anything else would reach Postgres as a 22P02 and answer 500.
  @ApiPropertyOptional({ description: 'The source (sales channel) connection id.', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ description: 'Order number or buyer.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: SalesDocumentFactFilterValues, description: 'Buyer tax id: given / asserted none / not known.' })
  @IsOptional()
  @IsIn(SalesDocumentFactFilterValues)
  tax?: SalesDocumentFactFilter;

  @ApiPropertyOptional({ enum: SalesDocumentFactFilterValues, description: 'Buyer asked for an invoice.' })
  @IsOptional()
  @IsIn(SalesDocumentFactFilterValues)
  wants?: SalesDocumentFactFilter;

  @ApiPropertyOptional({ description: 'Gross total, inclusive lower bound (decimal string).' })
  @IsOptional()
  @Matches(DECIMAL_AMOUNT)
  amountFrom?: string;

  @ApiPropertyOptional({ description: 'Gross total, exclusive upper bound (decimal string).' })
  @IsOptional()
  @Matches(DECIMAL_AMOUNT)
  amountBelow?: string;

  @ApiPropertyOptional({ description: 'ISO 4217 currency.' })
  @IsOptional()
  @Matches(/^[A-Za-z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ enum: PaymentMethodValues, description: '`unknown` = the source reported none.' })
  @IsOptional()
  @IsIn(PaymentMethodValues)
  payment?: PaymentMethod;

  @ApiPropertyOptional({ type: Boolean, description: 'Only orders with no real source (manual or system).' })
  @IsOptional()
  // Map the two literals and pass anything else through for `@IsBoolean()` to
  // reject, the `salesDocumentBlocked` precedent.
  @Transform(({ value }): unknown => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  sourceUnknown?: boolean;

  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 100, description: 'Page size' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 30;

  @ApiPropertyOptional({ description: "Opaque cursor from a previous page's `nextCursor`. Omit for the first page." })
  @IsOptional()
  @IsString()
  cursor?: string;
}
