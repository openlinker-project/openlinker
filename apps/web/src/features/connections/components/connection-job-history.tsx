/**
 * Connection job history
 *
 * The Health tab's collapsible 7-day job history (#4530): what ran on this
 * connection and when, filtered by result (all, without an error, with one)
 * and by job type, ten rows at a time. Nothing loads until it is opened; the
 * first page then brings the counts and the job-type list in one request.
 *
 * "With error" includes jobs a later run fixed - they show as done with their
 * error still behind the icon - because the point is to see when things went
 * wrong, not only what is wrong now.
 *
 * @module features/connections/components
 */
import { useState, type ReactElement } from 'react';
import {
  Accordion,
  DataTable,
  ErrorState,
  LoadingState,
  SegmentedControl,
  Select,
} from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { jobTypeLabel } from '../../sync-jobs';
import { useConnectionJobHistoryQuery } from '../hooks/use-connection-job-history-query';
import type { ConnectionJobHistoryResult } from '../api/connections.types';
import { useJobColumns } from './connection-job-columns';

export function ConnectionJobHistory({ connectionId }: { connectionId: string }): ReactElement {
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  const columns = useJobColumns();
  const [opened, setOpened] = useState(false);
  const [result, setResult] = useState<ConnectionJobHistoryResult>('all');
  const [jobType, setJobType] = useState('');
  const query = useConnectionJobHistoryQuery(connectionId, result, jobType, opened);

  // Offset paging over a live list can repeat a row when new jobs arrive
  // between pages; one row per id keeps the table's keys unique.
  const rows = [
    ...new Map(
      (query.data?.pages.flatMap((page) => page.items) ?? []).map((job) => [job.id, job])
    ).values(),
  ];
  const first = query.data?.pages[0];
  const total = first?.total ?? 0;
  // Listed by the name the operator reads, not by the code.
  const jobTypes = [...(first?.jobTypes ?? [])].sort((a, b) =>
    jobTypeLabel(a).localeCompare(jobTypeLabel(b))
  );
  const allCount = first?.windowTotal ?? undefined;
  const errorCount = first?.errorTotal ?? undefined;

  return (
    <Accordion
      className="connection-history"
      title={copy.history.title}
      count={allCount}
      onOpenChange={(open) => {
        if (open) setOpened(true);
      }}
    >
      <div className="connection-history__body">
        <div className="connection-history__filters">
          <SegmentedControl<ConnectionJobHistoryResult>
            aria-label={copy.history.resultLabel}
            value={result}
            onChange={setResult}
            options={[
              { value: 'all', label: copy.history.all },
              { value: 'clean', label: copy.history.clean },
              {
                value: 'error',
                label: copy.history.error,
                hint: errorCount === undefined ? undefined : String(errorCount),
              },
            ]}
          />
          <Select
            aria-label={copy.history.typeLabel}
            value={jobType}
            onChange={(e) => setJobType(e.target.value)}
          >
            <option value="">{copy.history.allTypes}</option>
            {jobTypes.map((type) => (
              <option key={type} value={type}>
                {jobTypeLabel(type)}
              </option>
            ))}
          </Select>
        </div>
        {query.isLoading ? (
          <LoadingState title={copy.history.loading} message={copy.loadingMessage} />
        ) : null}
        {query.error ? (
          <ErrorState
            title={copy.history.errorTitle}
            message={describeApiError(query.error, 'connections')}
            action={
              <button
                type="button"
                className="button button--secondary"
                onClick={() => void query.refetch()}
              >
                {copy.retry}
              </button>
            }
          />
        ) : null}
        {query.data && rows.length === 0 ? (
          <p className="connection-card__hint">{copy.history.empty}</p>
        ) : null}
        {rows.length > 0 ? (
          <DataTable
            className="connection-table"
            caption={copy.history.title}
            columns={columns}
            rows={rows}
            rowKey={(job) => job.id}
          />
        ) : null}
        {query.hasNextPage ? (
          <button
            type="button"
            className="button button--secondary connection-history__more"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {interpolate(copy.history.more, { n: Math.max(0, total - rows.length) })}
          </button>
        ) : null}
      </div>
    </Accordion>
  );
}
