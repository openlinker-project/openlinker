/**
 * Connection Job History Response DTO
 *
 * One page of a connection's last-7-days job history for the Health tab
 * (#4530). Rows use the same shape as the diagnostics recent-jobs table,
 * `supersededAt` included, so both tables render one way. The counts and the
 * job-type list are read once, for the first page; later pages carry null.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import type { ConnectionJobHistory } from '../../application/types/connection-diagnostics.types';
import { RecentJobSummaryDto } from './connection-diagnostics-response.dto';

export class ConnectionJobHistoryResponseDto {
  @ApiProperty({ type: [RecentJobSummaryDto], description: 'Jobs on this page, newest first' })
  items!: RecentJobSummaryDto[];

  @ApiProperty({
    description: 'Jobs matching the filter within the window; null on any page after the first',
    nullable: true,
    type: Number,
  })
  total!: number | null;

  @ApiProperty({
    description: 'Every job within the window, whatever the filters; null after the first page',
    nullable: true,
    type: Number,
  })
  windowTotal!: number | null;

  @ApiProperty({
    description: 'Jobs within the window that recorded an error, whatever the filters; null after the first page',
    nullable: true,
    type: Number,
  })
  errorTotal!: number | null;

  @ApiProperty({
    type: [String],
    nullable: true,
    description: 'Every job type this connection ran within the window; null after the first page',
  })
  jobTypes!: string[] | null;

  @ApiProperty({ description: 'Start of the window (ISO 8601)' })
  since!: string;

  static fromDomain(history: ConnectionJobHistory): ConnectionJobHistoryResponseDto {
    const dto = new ConnectionJobHistoryResponseDto();
    dto.items = history.page.items.map((j) => RecentJobSummaryDto.fromJob(j, history.latestSuccessByJobType));
    dto.total = history.page.total;
    dto.windowTotal = history.page.windowTotal;
    dto.errorTotal = history.page.errorTotal;
    dto.jobTypes = history.page.jobTypes;
    dto.since = history.since.toISOString();
    return dto;
  }
}
