/**
 * Connection Job History Response DTO
 *
 * One page of a connection's last-7-days job history for the Health tab
 * (#4530). Rows use the same shape as the diagnostics recent-jobs table,
 * `supersededAt` included, so both tables render one way.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import type { ConnectionJobHistory } from '../../application/types/connection-diagnostics.types';
import { RecentJobSummaryDto } from './connection-diagnostics-response.dto';

export class ConnectionJobHistoryResponseDto {
  @ApiProperty({ type: [RecentJobSummaryDto], description: 'Jobs on this page, newest first' })
  items!: RecentJobSummaryDto[];

  @ApiProperty({ description: 'Jobs matching the filter within the window' })
  total!: number;

  @ApiProperty({ type: [String], description: 'Every job type this connection ran within the window' })
  jobTypes!: string[];

  @ApiProperty({ description: 'Start of the window (ISO 8601)' })
  since!: string;

  static fromDomain(history: ConnectionJobHistory): ConnectionJobHistoryResponseDto {
    const dto = new ConnectionJobHistoryResponseDto();
    dto.items = history.page.items.map((j) => RecentJobSummaryDto.fromJob(j, history.latestSuccessByJobType));
    dto.total = history.page.total;
    dto.jobTypes = history.page.jobTypes;
    dto.since = history.since.toISOString();
    return dto;
  }
}
