/**
 * Order Pipeline Summary Query DTO
 *
 * Query parameters for GET /orders/pipeline-summary (#4552). Both bounds are
 * optional instants; left out, the window is the current UTC day. A client
 * that knows the operator's time zone sends the local day so "today" means
 * the operator's today.
 *
 * @module apps/api/src/orders/http/dto
 */
import { IsDateString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class OrderPipelineSummaryQueryDto {
  @ApiPropertyOptional({
    description:
      'Window start, inclusive (ISO 8601). Defaults to today 00:00 UTC, or to `to` minus 24 h when only `to` is given.',
    example: '2026-12-12T23:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({
    description:
      'Window end, exclusive (ISO 8601). Defaults to `from` plus 24 h. Must be after `from`.',
    example: '2026-12-13T23:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  to?: string;
}
