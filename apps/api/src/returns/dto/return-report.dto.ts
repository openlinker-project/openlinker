/**
 * Return Report DTOs (#4624 E7)
 *
 * @module apps/api/src/returns/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class ReturnReportQueryDto {
  @ApiPropertyOptional({ enum: ['30', '90'], default: '30' })
  @IsOptional()
  @IsIn(['30', '90'])
  days?: '30' | '90';
}

export class ReturnReportReasonDto {
  @ApiProperty({ description: 'The return reason, from the refund vocabulary.' }) reason!: string;
  @ApiProperty() units!: number;
  @ApiProperty({ description: 'Percent of the returned units, one decimal.' }) share!: number;
}

export class ReturnReportProductDto {
  @ApiProperty() productId!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty() units!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Returned over sold units of this product in the window, percent; null when nothing was sold or sales could not be read.' })
  returnRate!: number | null;
  @ApiProperty({ type: String, nullable: true, description: 'Its most common reason.' }) reason!: string | null;
}

export class ReturnReportResponseDto {
  @ApiProperty() days!: number;
  @ApiProperty() returnCount!: number;
  @ApiProperty() units!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Returned over sold units in the window, percent.' })
  returnRate!: number | null;
  @ApiProperty({ type: [ReturnReportReasonDto] }) byReason!: ReturnReportReasonDto[];
  @ApiProperty({ type: [ReturnReportProductDto] }) topProducts!: ReturnReportProductDto[];
  @ApiProperty({ type: Number, nullable: true }) openToReceiveHours!: number | null;
  @ApiProperty({ type: Number, nullable: true }) receiveToRefundHours!: number | null;
}
