/**
 * Analytics Degradation Banner
 *
 * Page-level warning for connections whose ingestion appears stalled or
 * disconnected. Ships status-only for v1 — see Decision 4 in
 * docs/plans/implementation-plan-analytics-page-shell.md.
 *
 * It is the page's standard `Alert`, like every other notice on Analytics, and
 * it stays ONE alert however many connections are affected: one connection is
 * named in the title, several are summarised (count in the title, the first few
 * names in the body) and the full list is one click away on Sync progress. A
 * stack of one alert per connection buried the page on a large install.
 *
 * @module apps/web/src/features/analytics/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../../../shared/ui/alert';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { selectDegradedConnections } from '../lib/ingestion-trust.lib';
import type { ConnectionIngestionTrust } from '../api/analytics-trust.types';

interface AnalyticsDegradationBannerProps {
  connections: ConnectionIngestionTrust[];
}

/** How many connections the summary names before "and N more". */
const NAMED_LIMIT = 3;

export function AnalyticsDegradationBanner({
  connections,
}: AnalyticsDegradationBannerProps): ReactElement | null {
  const copy = useMessages('analytics').analyticsDegradationBanner;
  const format = useFormat();
  const degraded = selectDegradedConnections(connections);

  const [first] = degraded;
  if (!first) {
    return null;
  }

  if (degraded.length === 1) {
    return (
      <Alert
        tone="error"
        data-testid="analytics-degradation-banner"
        title={
          first.lastPollAt
            ? interpolate(copy.notPolledSince, {
                connection: first.connectionName,
                date: format.dateTime(first.lastPollAt),
              })
            : interpolate(copy.neverPolled, { connection: first.connectionName })
        }
        action={
          <Link
            className="button button--secondary button--sm"
            to={`/cursors?connectionId=${encodeURIComponent(first.connectionId)}`}
          >
            {copy.viewSync}
          </Link>
        }
      >
        {copy.body}
      </Alert>
    );
  }

  const names = degraded.slice(0, NAMED_LIMIT).map((entry) => entry.connectionName);
  const rest = degraded.length - NAMED_LIMIT;
  // "A, B, C and 2 more": a locale list ("A, B, and C") would put a second "and" before the count.
  const named = rest > 0 ? names.join(', ') : format.list(names);

  return (
    <Alert
      tone="error"
      data-testid="analytics-degradation-banner"
      title={interpolate(copy.summary, { count: format.number(degraded.length) })}
      action={
        <Link className="button button--secondary button--sm" to="/cursors">
          {copy.viewSyncProgress}
        </Link>
      }
    >
      {copy.body}{' '}
      {rest > 0
        ? interpolate(copy.affectedMore, { names: named, count: format.number(rest) })
        : interpolate(copy.affected, { names: named })}
    </Alert>
  );
}
