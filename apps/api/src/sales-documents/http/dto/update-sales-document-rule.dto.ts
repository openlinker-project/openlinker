/**
 * PATCH /sales-documents/rules/:id body (#4488)
 *
 * Every field optional; an absent field keeps the stored value. `country` is
 * not editable - a rule that moves market is a different rule. An `active`
 * result passes the same collision gate as enabling.
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  CoreSalesDocumentKindValues,
  SalesDocumentRuleStatusValues,
  type SalesDocumentKind,
  type SalesDocumentRuleStatus,
} from '@openlinker/core/sales-documents';
import { SalesDocumentConditionDto } from './sales-document-condition.dto';

export class UpdateSalesDocumentRuleDto {
  @ApiProperty({ type: [SalesDocumentConditionDto], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesDocumentConditionDto)
  conditions?: SalesDocumentConditionDto[];

  @ApiProperty({ enum: CoreSalesDocumentKindValues, required: false })
  @IsOptional()
  @IsIn(CoreSalesDocumentKindValues)
  documentKind?: SalesDocumentKind;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiProperty({ required: false, nullable: true, description: 'null clears the end date' })
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiProperty({ enum: SalesDocumentRuleStatusValues, required: false })
  @IsOptional()
  @IsIn(SalesDocumentRuleStatusValues)
  status?: SalesDocumentRuleStatus;
}
