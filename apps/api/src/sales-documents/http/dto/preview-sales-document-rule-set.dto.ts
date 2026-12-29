/**
 * POST /sales-documents/rules/preview-set (#4507)
 *
 * The template wizard's preview: what every order of one country still
 * waiting for a document (last 30 days) would get under the country's active
 * rules plus a candidate set of rules and, optionally, a candidate last row.
 * A READ despite the verb - it persists nothing.
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CoreSalesDocumentKindValues,
  SalesDocumentCountryDefaultModeValues,
  SalesDocumentUnresolvedReasonValues,
  type SalesDocumentCountryDefaultMode,
  type SalesDocumentKind,
} from '@openlinker/core/sales-documents';
import type { SalesDocumentRuleSetPreview } from '@openlinker/core/orders';
import { SalesDocumentConditionDto } from './sales-document-condition.dto';

/** A template carries two or three rules; the cap only keeps one request bounded. */
const MAX_CANDIDATE_RULES = 20;

export class SalesDocumentCandidateRuleDto {
  @ApiProperty({ type: [SalesDocumentConditionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesDocumentConditionDto)
  conditions!: SalesDocumentConditionDto[];

  @ApiProperty({ enum: CoreSalesDocumentKindValues })
  @IsIn(CoreSalesDocumentKindValues)
  documentKind!: SalesDocumentKind;

  @ApiProperty()
  @IsUUID()
  connectionId!: string;
}

export class SalesDocumentCandidateLastRowDto {
  @ApiProperty({ enum: SalesDocumentCountryDefaultModeValues })
  @IsIn(SalesDocumentCountryDefaultModeValues)
  mode!: SalesDocumentCountryDefaultMode;

  @ApiPropertyOptional({ enum: CoreSalesDocumentKindValues, nullable: true, description: "Required for 'document' only" })
  @IsOptional()
  @IsIn(CoreSalesDocumentKindValues)
  documentKind?: SalesDocumentKind | null;

  @ApiPropertyOptional({ nullable: true, description: "Required for 'document' only" })
  @IsOptional()
  @IsUUID()
  connectionId?: string | null;
}

export class PreviewSalesDocumentRuleSetDto {
  @ApiProperty({ description: "ISO 3166-1 alpha-2, or '*' for Rest of world" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(8)
  country!: string;

  @ApiProperty({ type: [SalesDocumentCandidateRuleDto], description: 'Unsaved rules, evaluated as always in force' })
  @IsArray()
  @ArrayMaxSize(MAX_CANDIDATE_RULES)
  @ValidateNested({ each: true })
  @Type(() => SalesDocumentCandidateRuleDto)
  rules!: SalesDocumentCandidateRuleDto[];

  @ApiPropertyOptional({
    type: SalesDocumentCandidateLastRowDto,
    nullable: true,
    description: "Replaces the country's stored last row; absent or null keeps it",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SalesDocumentCandidateLastRowDto)
  lastRow?: SalesDocumentCandidateLastRowDto | null;
}

export class SalesDocumentRuleSetPreviewOutcomeDto {
  @ApiProperty({ enum: ['document', 'held'] })
  outcome!: 'document' | 'held';

  @ApiProperty({ type: String, nullable: true, description: "The document kind for 'document'; null for 'held'" })
  documentKind!: string | null;

  @ApiProperty({
    enum: SalesDocumentUnresolvedReasonValues,
    nullable: true,
    description: "Why the order is held for 'held'; null for 'document'",
  })
  reason!: string | null;

  @ApiProperty()
  count!: number;

  @ApiProperty({ type: [String], description: 'Up to five order ids, oldest first' })
  sample!: string[];
}

export class SalesDocumentRuleSetPreviewResponseDto {
  @ApiProperty({ description: 'Waiting orders decided; a lower bound when capped' })
  total!: number;

  @ApiProperty({ description: 'Reading stopped at the cap; show the counts as "N+"' })
  capped!: boolean;

  @ApiProperty({ type: [SalesDocumentRuleSetPreviewOutcomeDto] })
  outcomes!: SalesDocumentRuleSetPreviewOutcomeDto[];

  static fromDomain(preview: SalesDocumentRuleSetPreview): SalesDocumentRuleSetPreviewResponseDto {
    const dto = new SalesDocumentRuleSetPreviewResponseDto();
    dto.total = preview.total;
    dto.capped = preview.capped;
    dto.outcomes = preview.outcomes.map((outcome) => ({ ...outcome, sample: [...outcome.sample] }));
    return dto;
  }
}
