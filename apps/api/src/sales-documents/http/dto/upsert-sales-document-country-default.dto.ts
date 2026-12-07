/**
 * Upsert Sales-Document Country Default DTO (#2170, #4507)
 *
 * The country's last row. `mode` (#4507) is `document` (route to the kind and
 * connection, the only mode before #4507 and still the default), `inherit`
 * (fall through to Rest of world) or `hold` (hold on purpose). The kind and
 * the connection are required for `document` and refused otherwise; that
 * cross-field rule is the service's, answered as a 400 naming the field.
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CoreSalesDocumentKindValues,
  SalesDocumentCountryDefaultModeValues,
  type SalesDocumentCountryDefaultMode,
  type SalesDocumentKind,
} from '@openlinker/core/sales-documents';

export class UpsertSalesDocumentCountryDefaultDto {
  @ApiProperty({ description: "ISO 3166-1 alpha-2, or '*' for Rest of world" })
  @IsString()
  @IsNotEmpty()
  // `sales_document_country_defaults.country` is `varchar(8)` — without this
  // an oversized value surfaces as a raw DB error (500) instead of a clean
  // 400 (review, optional improvements).
  @MaxLength(8)
  country!: string;

  @ApiPropertyOptional({
    enum: SalesDocumentCountryDefaultModeValues,
    description: "Absent reads 'document'. 'inherit' is refused for Rest of world ('*').",
  })
  @IsOptional()
  @IsIn(SalesDocumentCountryDefaultModeValues)
  mode?: SalesDocumentCountryDefaultMode;

  @ApiPropertyOptional({ enum: CoreSalesDocumentKindValues, nullable: true, description: "Required for 'document' only" })
  @IsOptional()
  @IsIn(CoreSalesDocumentKindValues)
  documentKind?: SalesDocumentKind | null;

  @ApiPropertyOptional({ nullable: true, description: "Required for 'document' only" })
  @IsOptional()
  @IsUUID()
  connectionId?: string | null;
}
