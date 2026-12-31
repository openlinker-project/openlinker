/**
 * Shop Product Link DTOs (#4729)
 *
 * @module apps/api/src/listings/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ShopProductLinkBlockerValues,
  ShopProductLinkMethodValues,
  ShopProductLinkPhaseValues,
  ShopProductLinkReasonValues,
  type ShopProductLink,
  type ShopProductLinkBlocker,
  type ShopProductLinkMethod,
  type ShopProductLinkPhase,
  type ShopProductLinkReason,
} from '@openlinker/core/listings';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** The statuses a compared row can have. A row still to be compared is never returned. */
const LINK_STATUSES = ['suggested', 'unclear', 'unmatched', 'linked'] as const;
const MAX_APPROVALS = 100;

export class ShopProductLinkCheckDto {
  @ApiProperty()
  checkId!: string;

  @ApiProperty({ enum: ShopProductLinkPhaseValues })
  phase!: ShopProductLinkPhase;

  @ApiProperty({ description: 'Products read from the shop so far, each choice counted' })
  readCount!: number;

  @ApiProperty()
  startedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  finishedAt!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'When it stopped, or null' })
  failedAt!: string | null;
}

export class ShopProductLinkCountsDto {
  @ApiProperty()
  suggested!: number;

  @ApiProperty()
  unclear!: number;

  @ApiProperty()
  unmatched!: number;

  @ApiProperty()
  linked!: number;
}

export class ShopProductLinkOverviewDto {
  @ApiProperty({
    enum: ShopProductLinkBlockerValues,
    nullable: true,
    description: 'Why products of this shop cannot be linked, or null',
  })
  blocker!: ShopProductLinkBlocker | null;

  @ApiProperty({ type: ShopProductLinkCheckDto, nullable: true })
  check!: ShopProductLinkCheckDto | null;

  @ApiProperty({ type: ShopProductLinkCountsDto })
  counts!: ShopProductLinkCountsDto;
}

export class ShopProductLinkVariantDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  productId!: string;

  @ApiProperty()
  productName!: string;

  @ApiProperty({ type: Object, nullable: true })
  attributes!: Record<string, string> | null;

  @ApiProperty({ type: String, nullable: true })
  sku!: string | null;

  @ApiProperty({ type: String, nullable: true })
  barcode!: string | null;
}

export class ShopProductLinkRowDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: LINK_STATUSES })
  status!: ShopProductLink['status'];

  @ApiProperty({ enum: ShopProductLinkReasonValues, nullable: true })
  reason!: ShopProductLinkReason | null;

  @ApiProperty({ enum: ShopProductLinkMethodValues, nullable: true })
  method!: ShopProductLinkMethod | null;

  @ApiProperty({ description: 'Name of the product in the shop' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The choice, e.g. "Red, M"' })
  variantName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sku!: string | null;

  @ApiProperty({ type: String, nullable: true })
  barcode!: string | null;

  @ApiProperty({ type: String, nullable: true })
  url!: string | null;

  @ApiProperty({ description: 'Whether this link was approved here, so it can be removed' })
  removable!: boolean;

  @ApiProperty({ type: [ShopProductLinkVariantDto], description: 'What it matches' })
  variants!: ShopProductLinkVariantDto[];
}

export class ShopProductLinkAttentionDto {
  @ApiProperty()
  connectionId!: string;

  @ApiProperty()
  connectionName!: string;

  @ApiProperty()
  checkId!: string;

  @ApiProperty({ description: 'Pairs that wait for an approval' })
  suggested!: number;
}

export class ListShopProductLinksQueryDto {
  @ApiPropertyOptional({ enum: LINK_STATUSES })
  @IsOptional()
  @IsIn(LINK_STATUSES)
  status?: ShopProductLink['status'];

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 25;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number = 0;
}

export class StartShopProductCheckDto {
  @ApiPropertyOptional({ description: 'Continue a check that stopped, instead of a new one' })
  @IsOptional()
  @IsBoolean()
  resume?: boolean;
}

export class ShopProductLinkApprovalDto {
  @ApiProperty()
  @IsUUID()
  linkId!: string;

  @ApiPropertyOptional({ description: 'The chosen variant of an unclear row' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  variantId?: string;
}

export class ApproveShopProductLinksDto {
  @ApiProperty({ type: [ShopProductLinkApprovalDto], maxItems: MAX_APPROVALS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_APPROVALS)
  @ValidateNested({ each: true })
  @Type(() => ShopProductLinkApprovalDto)
  links!: ShopProductLinkApprovalDto[];
}

export class ShopProductLinkApprovalResponseDto {
  @ApiProperty()
  linked!: number;

  @ApiProperty({ description: 'Pairs that could no longer be linked' })
  refused!: number;
}
