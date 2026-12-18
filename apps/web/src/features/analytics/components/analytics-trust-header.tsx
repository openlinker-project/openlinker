/**
 * Analytics Trust Header
 *
 * Per-connection data-coverage disclosure: freshness, "data from" coverage
 * window, and ingestion state. #2083 (real per-connection earliestOrderDate)
 * has since landed — see Decision 3 in
 * docs/plans/implementation-plan-analytics-page-shell.md for the coverage
 * row's history; this renders the real MIN(placedAt)-derived fact rather
 * than the connectionCreatedAt approximation that row shipped with.
 *
 * Row layout follows the mockup's single-line fact string ("data from … ·
 * synced …" + status badge, right-aligned, mono/tabular-nums) rather than
 * stacked label/value pairs. The mockup's "Backfilling" state and its
 * range-gated "Covers N of M days" coverage-ratio note are deliberately
 * NOT implemented here — see Decision 3a / Decision 4 in the plan: neither
 * `GET /analytics/trust` nor `ConnectionIngestionStatus` carries a
 * range-aware coverage fact today, and inventing one would render a number
 * this page cannot honestly support. Follow-up once #1990 exists.
 *
 * @module apps/web/src/features/analytics/components
 */
import type { ReactElement } from 'react';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  StatusBadge,
  TimeDisplay,
  type StatusBadgeTone,
} from '../../../shared/ui';
import { CollapsibleList } from '../../../shared/ui/overflow-list';
import type {
  ConnectionIngestionStatus,
  ConnectionIngestionTrust,
} from '../api/analytics-trust.types';

interface AnalyticsTrustHeaderProps {
  connections: ConnectionIngestionTrust[];
}

const STATUS_TONE: Record<ConnectionIngestionStatus, StatusBadgeTone> = {
  fresh: 'success',
  stalled: 'error',
  disconnected: 'error',
  'never-ingested': 'neutral',
  unknown: 'neutral',
};

type StatusLabelKey = 'fresh' | 'stalled' | 'disconnected' | 'neverIngested' | 'unknown';

const STATUS_LABEL_KEY: Record<ConnectionIngestionStatus, StatusLabelKey> = {
  fresh: 'fresh',
  stalled: 'stalled',
  disconnected: 'disconnected',
  'never-ingested': 'neverIngested',
  unknown: 'unknown',
};

/** Rows shown before the rest fold into a searchable accordion. */
const TRUST_ROW_LIMIT = 6;

export function AnalyticsTrustHeader({ connections }: AnalyticsTrustHeaderProps): ReactElement {
  const copy = useMessages('analytics').analyticsTrustHeader;
  const renderRow = (entry: ConnectionIngestionTrust): ReactElement => (
    <div className="trust-header__row" key={entry.connectionId}>
            <span className="trust-header__name">
              <span
                className="trust-header__dot"
                data-channel={entry.platformType}
                aria-hidden="true"
              />
              {entry.connectionName}
            </span>
            <span className="trust-header__facts">
              {entry.earliestOrderDate
                ? renderRich(copy.dataFrom, {
                    date: () => <TimeDisplay iso={entry.earliestOrderDate ?? ''} format="date" />,
                  })
                : copy.noOrders}
              {' · '}
              {entry.lastPollAt
                ? renderRich(copy.synced, {
                    time: () => <TimeDisplay iso={entry.lastPollAt ?? ''} format="time" />,
                  })
                : copy.neverPolled}
              <StatusBadge tone={STATUS_TONE[entry.status]} withDot>
                {copy.status[STATUS_LABEL_KEY[entry.status]]}
              </StatusBadge>
            </span>
          </div>
  );
  return (
    <article className="panel panel--dense">
      <div className="panel__header">
        <div className="trust-header__title-group">
          <h3 className="section-title">{copy.title}</h3>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="analytics-info-popover-trigger"
                aria-label={copy.aboutDates}
              >
                &#9432;
              </button>
            </PopoverTrigger>
            <PopoverContent>{copy.aboutDatesBody}</PopoverContent>
          </Popover>
        </div>
      </div>
      <div className="trust-header">
        {connections.slice(0, TRUST_ROW_LIMIT).map(renderRow)}
      </div>
      {connections.length > TRUST_ROW_LIMIT ? (
        <CollapsibleList
          title={interpolate(copy.showAll, { count: connections.length })}
          items={connections.slice(TRUST_ROW_LIMIT).map((entry) => ({
            key: entry.connectionId,
            searchText: `${entry.connectionName} ${entry.platformType}`,
            node: renderRow(entry),
          }))}
        />
      ) : null}
    </article>
  );
}
