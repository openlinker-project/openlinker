/**
 * Source Order DTOs (#4458)
 *
 * Request and response shapes for fetching one order from an order source on
 * an operator's request. The preview is a projection of what the source
 * reports right now; nothing in it is persisted.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  SourceOrderReferenceKindValues,
  type SourceOrderPreview,
  type SourceOrderReferenceKind,
  type SourceOrderSyncResult,
} from '@openlinker/core/orders';

export class SourceOrderReferenceDto {
  @ApiProperty({
    description:
      "What the operator pasted: the source's order id, or (where the source supports it) a payment reference such as Allegro's transaction number.",
    example: '3e895572-9297-4d80-b151-353deb95bff6',
  })
  // Trimmed before validation, so whitespace alone is refused here rather than
  // reaching a source as an empty order id.
  @Transform(({ value }): unknown => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;
}

export class SourceOrderPreviewLineDto {
  @ApiProperty({ example: 'Kubek ceramiczny 350 ml' })
  name!: string;

  @ApiProperty({ example: 2 })
  quantity!: number;

  @ApiProperty({ description: 'Unit price as the source reports it.', example: 39 })
  unitPrice!: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  imageUrl!: string | null;
}

export class SourceOrderPreviewResponseDto {
  @ApiProperty()
  connectionId!: string;

  @ApiProperty({ description: 'The reference as pasted, trimmed.' })
  reference!: string;

  @ApiProperty({ description: "The source's own order id the reference resolved to." })
  externalOrderId!: string;

  @ApiProperty({ enum: SourceOrderReferenceKindValues })
  resolvedFrom!: SourceOrderReferenceKind;

  @ApiPropertyOptional({ type: String, nullable: true })
  orderNumber!: string | null;

  @ApiProperty({
    description: 'Status as the source adapter mapped it, e.g. processing, pending, cancelled.',
    example: 'processing',
  })
  status!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'paid' })
  paymentStatus!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' })
  placedAt!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  buyerName!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  deliveryMethod!: string | null;

  @ApiProperty({ type: [SourceOrderPreviewLineDto] })
  lines!: SourceOrderPreviewLineDto[];

  @ApiProperty({ example: 149 })
  total!: number;

  @ApiProperty({ example: 'PLN' })
  currency!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Set when OpenLinker already has this order; fetching it updates it.',
  })
  internalOrderId!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'A queued or running fetch of this order, when one exists.',
  })
  activeJobId!: string | null;
}

export class SourceOrderSyncResponseDto {
  @ApiProperty()
  externalOrderId!: string;

  @ApiProperty({ enum: SourceOrderReferenceKindValues })
  resolvedFrom!: SourceOrderReferenceKind;

  @ApiProperty({ description: 'Stream entry id; the job row is written later by the worker.' })
  jobId!: string;

  @ApiProperty({ description: 'Resolves the job via GET /sync/jobs/lookup?idempotencyKey=.' })
  idempotencyKey!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Set when the order already exists in OpenLinker; the job updates it.',
  })
  internalOrderId!: string | null;

  @ApiProperty({
    description:
      'A fetch of this order was already queued in the same minute, so nothing new was queued.',
  })
  alreadyQueued!: boolean;
}

export function toSourceOrderPreviewDto(preview: SourceOrderPreview): SourceOrderPreviewResponseDto {
  return {
    ...preview,
    lines: preview.lines.map((line) => ({ ...line })),
  };
}

export function toSourceOrderSyncDto(result: SourceOrderSyncResult): SourceOrderSyncResponseDto {
  return { ...result };
}
