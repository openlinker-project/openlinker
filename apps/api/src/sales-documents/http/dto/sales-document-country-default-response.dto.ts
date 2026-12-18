/**
 * Sales-Document Country Default Response DTO (#2170, #4507)
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  SalesDocumentCountryDefaultModeValues,
  type SalesDocumentCountryDefault,
  type SalesDocumentCountryDefaultMode,
} from '@openlinker/core/sales-documents';

export class SalesDocumentCountryDefaultResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  country!: string;

  @ApiProperty({ enum: SalesDocumentCountryDefaultModeValues })
  mode!: SalesDocumentCountryDefaultMode;

  @ApiProperty({ type: String, nullable: true, description: "Null unless mode is 'document'" })
  documentKind!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Null unless mode is 'document'" })
  connectionId!: string | null;

  static fromDomain(
    countryDefault: SalesDocumentCountryDefault,
  ): SalesDocumentCountryDefaultResponseDto {
    const dto = new SalesDocumentCountryDefaultResponseDto();
    dto.id = countryDefault.id;
    dto.country = countryDefault.country;
    dto.mode = countryDefault.mode;
    dto.documentKind = countryDefault.documentKind;
    dto.connectionId = countryDefault.connectionId;
    return dto;
  }
}
