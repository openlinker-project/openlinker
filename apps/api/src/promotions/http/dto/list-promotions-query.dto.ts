/**
 * List Promotions Query DTO (#4565)
 *
 * The filters a saved view of the Promotions list may carry. `GET /promotions`
 * returns every promotion and the list filters on screen, so this DTO has no
 * route of its own: it is what the saved-views policy validates a stored
 * promotions query against. The values are the list's own vocabulary (`tab`
 * is the status the old tabs wrote, `draft` meaning an inactive promotion).
 *
 * @module apps/api/src/promotions/http/dto
 */
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export const PROMOTION_LIST_TAB_VALUES = ['active', 'paused', 'scheduled', 'draft', 'ended'] as const;
export const PROMOTION_LIST_ATTENTION_VALUES = ['stock', 'limit'] as const;

export class ListPromotionsQueryDto {
  @ApiPropertyOptional({ enum: PROMOTION_LIST_TAB_VALUES, description: 'Promotion status' })
  @IsOptional()
  @IsIn(PROMOTION_LIST_TAB_VALUES)
  tab?: (typeof PROMOTION_LIST_TAB_VALUES)[number];

  @ApiPropertyOptional({ enum: PROMOTION_LIST_ATTENTION_VALUES, description: 'Why OpenLinker paused it' })
  @IsOptional()
  @IsIn(PROMOTION_LIST_ATTENTION_VALUES)
  attention?: (typeof PROMOTION_LIST_ATTENTION_VALUES)[number];

  @ApiPropertyOptional({ description: 'Sales channel (connection id)' })
  @IsOptional()
  @IsUUID()
  channel?: string;

  @ApiPropertyOptional({ enum: ['gift'], description: 'Benefit kind' })
  @IsOptional()
  @IsIn(['gift'])
  benefit?: 'gift';
}
