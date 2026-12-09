/**
 * Connection Job History Query DTO
 *
 * Query parameters for `GET /connections/:id/diagnostics/job-history` (#4530).
 *
 * @module apps/api/src/integrations/http/dto
 */
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ConnectionJobHistoryResultValues,
  JobTypeValues,
  type ConnectionJobHistoryResult,
  type JobType,
} from '@openlinker/core/sync';

export class ConnectionJobHistoryQueryDto {
  @ApiPropertyOptional({
    enum: ConnectionJobHistoryResultValues,
    default: 'all',
    description: '`clean`: jobs without a recorded error; `error`: jobs with one (dead or retrying)',
  })
  @IsOptional()
  @IsEnum(ConnectionJobHistoryResultValues)
  result?: ConnectionJobHistoryResult = 'all';

  @ApiPropertyOptional({ enum: JobTypeValues, description: 'Only this job type' })
  @IsOptional()
  @IsEnum(JobTypeValues)
  jobType?: JobType;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 50, description: 'Page size' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 10;

  @ApiPropertyOptional({ default: 0, minimum: 0, description: 'Number of items to skip' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
