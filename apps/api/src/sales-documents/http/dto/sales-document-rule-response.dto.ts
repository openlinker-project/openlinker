/**
 * Sales-Document Rule Response DTO (#2170)
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  SalesDocumentRuleStatusValues,
  type SalesDocumentRule,
  type SalesDocumentRuleStatus,
} from '@openlinker/core/sales-documents';
import { SalesDocumentConditionDto } from './sales-document-condition.dto';

export class SalesDocumentRuleResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  country!: string;

  @ApiProperty({ type: [SalesDocumentConditionDto] })
  conditions!: SalesDocumentConditionDto[];

  @ApiProperty()
  documentKind!: string;

  @ApiProperty()
  connectionId!: string;

  @ApiProperty()
  effectiveFrom!: string;

  @ApiProperty({ nullable: true })
  effectiveTo!: string | null;

  @ApiProperty({ nullable: true })
  provenance!: string | null;

  @ApiProperty({ enum: SalesDocumentRuleStatusValues, description: 'A draft never routes (#4488)' })
  status!: SalesDocumentRuleStatus;

  @ApiProperty({
    type: [String],
    description:
      'Ids of the ACTIVE rules this one can match an order with (#4488). On a draft: ' +
      'the rules it would collide with if enabled.',
  })
  overlapsWith!: string[];

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  static fromDomain(
    rule: SalesDocumentRule,
    overlapsWith: readonly string[] = [],
  ): SalesDocumentRuleResponseDto {
    const dto = new SalesDocumentRuleResponseDto();
    dto.id = rule.id;
    dto.country = rule.country;
    dto.conditions = rule.conditions.map((c) => SalesDocumentConditionDto.fromDomain(c));
    dto.documentKind = rule.documentKind;
    dto.connectionId = rule.connectionId;
    dto.effectiveFrom = rule.effectiveFrom.toISOString().slice(0, 10);
    dto.effectiveTo = rule.effectiveTo ? rule.effectiveTo.toISOString().slice(0, 10) : null;
    dto.provenance = rule.provenance;
    dto.status = rule.status;
    dto.overlapsWith = [...overlapsWith];
    dto.createdAt = rule.createdAt.toISOString();
    dto.updatedAt = rule.updatedAt.toISOString();
    return dto;
  }
}
