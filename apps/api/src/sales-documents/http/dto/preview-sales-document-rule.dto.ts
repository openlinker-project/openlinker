/**
 * POST /sales-documents/rules/preview (#4488)
 *
 * The overlap-check body plus the document kind and connection: how many
 * orders still waiting for a document (last 30 days) this draft would route.
 * Answers the same selection the re-evaluation job processes, so the composer's
 * "will also cover N orders" line and the job agree.
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { IsIn, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { CoreSalesDocumentKindValues, type SalesDocumentKind } from '@openlinker/core/sales-documents';
import type { SalesDocumentRulePreview } from '@openlinker/core/orders';
import { CheckSalesDocumentRuleOverlapDto } from './check-sales-document-rule-overlap.dto';

export class PreviewSalesDocumentRuleDto extends CheckSalesDocumentRuleOverlapDto {
  @ApiProperty({ enum: CoreSalesDocumentKindValues })
  @IsIn(CoreSalesDocumentKindValues)
  documentKind!: SalesDocumentKind;

  @ApiProperty()
  @IsUUID()
  connectionId!: string;
}

export class SalesDocumentRulePreviewResponseDto {
  @ApiProperty({ description: 'Waiting orders the draft would route; a lower bound when capped' })
  count!: number;

  @ApiProperty({ description: 'Counting stopped at the cap; show the count as "N+"' })
  capped!: boolean;

  @ApiProperty({ type: [String], description: 'Up to five order ids, oldest first' })
  sample!: string[];

  static fromDomain(preview: SalesDocumentRulePreview): SalesDocumentRulePreviewResponseDto {
    const dto = new SalesDocumentRulePreviewResponseDto();
    dto.count = preview.count;
    dto.capped = preview.capped;
    dto.sample = [...preview.sample];
    return dto;
  }
}
