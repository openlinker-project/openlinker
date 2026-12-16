/**
 * Start page area tiles (#4553)
 *
 * Connections and sync, sales, catalogue and offers, automations. Each tile
 * owns its reads (shared with the page through the query cache) and renders
 * its own skeleton and retry.
 *
 * @module pages/start
 */
import { useMemo, type ReactElement } from 'react';
import { Link } from 'react-router-dom';

import type { useAnalyticsTrustQuery } from '../../features/analytics';
import { useAnalyticsSettingsQuery, useSalesAnalyticsQuery } from '../../features/analytics';
import { useAllAutomationRulesQuery } from '../../features/automation';
import type { Connection } from '../../features/connections';
import type { useListingsCountQuery } from '../../features/listings';
import { useListingChannelCounts } from '../../features/listings';
import { resolvePlatformShortLabel } from '../../features/mappings';
import { useProductsCountQuery } from '../../features/products';
import { usePromotionsQuery } from '../../features/promotions';
import type { useSyncJobsQuery } from '../../features/sync-jobs';
import { usePermission } from '../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';
import {
  capitalize,
  cumulativeRevenue,
  localDay,
  revenueUntil,
  seriesTotal,
  START_REFRESH_MS,
  utcDaysCovering,
  type CumulativeSeries,
} from './start-page.lib';
import { isBrokenConnection, liveConnections, StartTile, tileState } from './start-tile';

type TrustQuery = ReturnType<typeof useAnalyticsTrustQuery>;
type JobsQuery = ReturnType<typeof useSyncJobsQuery>;
type ListingsCountQuery = ReturnType<typeof useListingsCountQuery>;
type ConnectionsQuery = { data?: Connection[]; isError: boolean; isPending: boolean; error?: unknown; refetch: () => unknown };

/* ---------- Połączenia i synchronizacja ---------- */

export function ConnectionsTile({
  connections,
  trust,
  deadJobs,
}: {
  connections: ConnectionsQuery;
  trust: TrustQuery;
  deadJobs: JobsQuery;
}): ReactElement {
  const copy = useMessages('start').connections;
  const format = useFormat();
  const platforms = usePlatforms();
  const canReauth = usePermission('connections:write');
  const rows = liveConnections(connections.data ?? []);
  // The trust read covers order sources only; it adds the last import or poll time where it has one.
  const seenById = new Map((trust.data?.connections ?? []).map((c) => [c.connectionId, c]));
  const dead = deadJobs.data?.total ?? 0;

  return (
    <StartTile
      className="start-conn-tile"
      title={copy.title}
      titleTo="/connections"
      headingId="start-conn-title"
      state={tileState(connections, trust, deadJobs)}
      onRetry={() => {
        if (connections.isError) void connections.refetch();
        if (trust.isError) void trust.refetch();
        if (deadJobs.isError) void deadJobs.refetch();
      }}
    >
      <ul className="start-conns">
        {rows.map((row) => {
          const broken = isBrokenConnection(row);
          const trustRow = seenById.get(row.id);
          const lastPoll = trustRow?.lastPollAt;
          const detail =
            row.status === 'disabled'
              ? copy.disabled
              : trustRow?.lastOrderIngestedAt
                ? interpolate(copy.ordersAgo, { when: format.relativeTime(trustRow.lastOrderIngestedAt) })
                : lastPoll
                  ? interpolate(copy.checkedAgo, { when: format.relativeTime(lastPoll) })
                  : copy.working;
          return (
            <li key={row.id} className="start-conn" data-tone={broken ? 'error' : undefined}>
              <span className="start-conn__name">
                {row.name}
                <span className="start-conn__kind">{resolvePlatformShortLabel(platforms, row.platformType)}</span>
              </span>
              {broken && canReauth ? (
                <Link to={`/connections/${row.id}`} className="button button--primary button--sm">
                  {copy.reauth}
                </Link>
              ) : (
                <span className="start-quiet">{broken ? copy.needsSignIn : detail}</span>
              )}
            </li>
          );
        })}
        <li className="start-conn" data-tone={dead > 0 ? 'error' : undefined}>
          <span className="start-conn__name">
            {copy.jobs}
            <span className="start-conn__kind">{copy.jobsKind}</span>
          </span>
          {dead > 0 ? (
            <Link to="/jobs-logs?status=dead" className="button button--secondary button--sm">
              {interpolate(copy.jobsCheck, { n: format.number(dead) })}
            </Link>
          ) : (
            <span className="start-quiet">{copy.jobsAllPassed}</span>
          )}
        </li>
      </ul>
    </StartTile>
  );
}

/* ---------- Sprzedaż ---------- */

const CHART_WIDTH = 320;
const CHART_HEIGHT = 96;

interface SalesChartProps {
  today: CumulativeSeries;
  lastWeek: CumulativeSeries;
  /** Hours since local midnight, where today's line ends. */
  nowHour: number;
  label: string;
}

/** `points[i]` is the total at the END of hour i, so it sits at `x(i + 1)` after a zero at midnight; today ends at now. */
function SalesChart({ today, lastWeek, nowHour, label }: SalesChartProps): ReactElement {
  const max = Math.max(seriesTotal(lastWeek), seriesTotal(today), 1);
  const span = Math.max(today.hours, lastWeek.hours);
  const x = (hour: number): number => (hour / span) * CHART_WIDTH;
  const y = (v: number): number => CHART_HEIGHT - 4 - (v / max) * (CHART_HEIGHT - 12);
  const coords = (points: number[], endAt?: number): Array<[number, number]> => [
    [x(0), y(0)],
    ...points.map((v, i): [number, number] => [
      x(endAt !== undefined && i === points.length - 1 ? Math.min(i + 1, endAt) : i + 1),
      y(v),
    ]),
  ];
  const line = (pairs: Array<[number, number]>): string => pairs.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const todayCoords = coords(today.points, nowHour);
  const dot = today.points.length > 0 ? todayCoords[todayCoords.length - 1] : null;
  return (
    <svg className="start-chart" viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img" aria-label={label}>
      <polyline className="start-chart__last" points={line(coords(lastWeek.points))} />
      <polyline className="start-chart__today" points={line(todayCoords)} />
      {dot ? <circle className="start-chart__now" cx={dot[0]} cy={dot[1]} r="3.5" /> : null}
    </svg>
  );
}

export function SalesTile({ now }: { now: Date }): ReactElement {
  const copy = useMessages('start').sales;
  const format = useFormat();
  const dayStart = localDay(now).start.getTime();
  const today = useMemo(() => localDay(new Date(dayStart)), [dayStart]);
  const weekAgo = useMemo(() => localDay(new Date(dayStart), 7), [dayStart]);
  const todayQuery = useSalesAnalyticsQuery(
    { ...utcDaysCovering(today), granularity: 'hour' },
    { refetchInterval: START_REFRESH_MS },
  );
  const weekAgoQuery = useSalesAnalyticsQuery({ ...utcDaysCovering(weekAgo), granularity: 'hour' });

  const todaySeries = cumulativeRevenue(todayQuery.data?.headline.hourlyTrend ?? [], today, now);
  const weekAgoSeries = cumulativeRevenue(weekAgoQuery.data?.headline.hourlyTrend ?? [], weekAgo);
  const elapsedMs = now.getTime() - today.start.getTime();
  const atThisTime = revenueUntil(
    weekAgoQuery.data?.headline.hourlyTrend ?? [],
    weekAgo,
    new Date(weekAgo.start.getTime() + elapsedMs),
  );
  const settings = useAnalyticsSettingsQuery();
  // Both reads name no currency when no stamped order falls in their window; the
  // system reporting currency (the settings' default rung) is what they would have named.
  const reportingCurrency = settings.data?.displayCurrencySource === 'default' ? settings.data.displayCurrency : undefined;
  const currency = todayQuery.data?.headline.currency ?? weekAgoQuery.data?.headline.currency ?? reportingCurrency;
  const todayAmount = format.money(seriesTotal(todaySeries), currency);
  const lastWeekAmount = format.money(atThisTime, currency);
  const weekday = format.weekday(now.toISOString());

  return (
    <StartTile
      className="start-sales-tile"
      title={copy.title}
      titleTo="/analytics"
      headingId="start-sales-title"
      state={tileState(todayQuery, weekAgoQuery)}
      onRetry={() => {
        if (todayQuery.isError) void todayQuery.refetch();
        if (weekAgoQuery.isError) void weekAgoQuery.refetch();
      }}
    >
      <div className="start-sales">
        <div className="start-sales__fig">
          <span className="start-big">{todayAmount}</span>
          <span className="start-quiet">{interpolate(copy.lastWeek, { amount: lastWeekAmount })}</span>
        </div>
        <SalesChart
          today={todaySeries}
          lastWeek={weekAgoSeries}
          nowHour={elapsedMs / 3_600_000}
          label={interpolate(copy.chartLabel, {
            today: todayAmount,
            time: format.time(now.toISOString()),
            lastWeek: lastWeekAmount,
          })}
        />
        <div className="start-legend" aria-hidden="true">
          <span>
            <i className="start-legend__today" />
            {copy.legendToday}
          </span>
          <span>
            <i className="start-legend__last" />
            {interpolate(copy.legendLastWeek, { weekday: capitalize(weekday) })}
          </span>
        </div>
      </div>
    </StartTile>
  );
}

/* ---------- Katalog i oferty ---------- */

const ACTIVE_ONLY = { lifecycle: 'Active' } as const;

export function CatalogTile({ listings, connections }: { listings: ListingsCountQuery; connections: ConnectionsQuery }): ReactElement {
  const copy = useMessages('start').catalog;
  const plural = usePlural();
  const format = useFormat();
  const products = useProductsCountQuery();
  const bundles = useProductsCountQuery({ bundles: 'only' });
  const promotions = usePromotionsQuery();
  const channelIds = useMemo(
    () =>
      liveConnections(connections.data ?? [])
        .filter((c) => c.enabledCapabilities.includes('OfferManager'))
        .map((c) => c.id),
    [connections.data],
  );
  const channelCounts = useListingChannelCounts(ACTIVE_ONLY, channelIds);
  const counts = [...channelCounts.values()];
  // A channel count still loading or failed leaves the number of channels unknown, so it is left out rather than guessed.
  const channels = connections.data && counts.every((n) => n !== undefined) ? counts.filter((n) => (n ?? 0) > 0).length : null;

  // Live offers only: an ended, draft or unsynced offer is not on sale in a channel.
  const total = listings.data?.lifecycleCounts?.Active ?? 0;
  const invalid = listings.data?.lifecycleCounts?.Invalid ?? 0;
  const activePromotions = (promotions.data ?? []).filter((p) => p.status === 'active').length;
  const queries = [listings, products, bundles, promotions];

  return (
    <StartTile
      className="start-cat-tile"
      title={copy.title}
      titleTo="/listings"
      headingId="start-cat-title"
      state={tileState(...queries)}
      onRetry={() => {
        for (const q of queries) if (q.isError) void q.refetch();
      }}
    >
      <div className="start-figure">
        <span className="start-big">{format.number(total)}</span>
        <span className="start-quiet">
          {channels !== null && channels > 0
            ? plural(total, copy.offersIn, { channels: plural(channels, copy.channels) })
            : plural(total, copy.offers)}
        </span>
      </div>
      <ul className="start-links">
        {invalid > 0 ? (
          <li>
            <Link to="/listings?tab=invalid" className="start-tonelink" data-tone="warning">
              {plural(invalid, copy.invalid)}
            </Link>
          </li>
        ) : null}
        <li>
          <Link to="/products" className="start-link">
            {plural(products.data?.total ?? 0, copy.products)}
          </Link>
        </li>
        <li>
          <Link to="/products?bundles=only" className="start-link">
            {plural(bundles.data?.total ?? 0, copy.bundles)}
          </Link>
        </li>
        <li>
          <Link to="/promotions" className="start-link">
            {plural(activePromotions, copy.promotions)}
          </Link>
        </li>
      </ul>
    </StartTile>
  );
}

/* ---------- Automatyzacje ---------- */

export function AutomationsTile(): ReactElement | null {
  const canRead = usePermission('automations:read');
  return canRead ? <AutomationsTileBody /> : null;
}

function AutomationsTileBody(): ReactElement {
  const copy = useMessages('start').automations;
  const plural = usePlural();
  const format = useFormat();
  const rules = useAllAutomationRulesQuery();
  const items = rules.data?.items ?? [];
  const enabled = items.filter((rule) => rule.isActive).length;
  const latest = items
    .filter((rule) => rule.lastRun !== null)
    .sort((a, b) => Date.parse(b.lastRun?.firedAt ?? '') - Date.parse(a.lastRun?.firedAt ?? ''))[0];
  // An unreadable envelope reads as zero rules, which would be a false claim.
  const state = rules.data?.envelopeUnreadable ? 'error' : tileState(rules);

  return (
    <StartTile
      className="start-auto-tile"
      title={copy.title}
      titleTo="/automations"
      headingId="start-auto-title"
      state={state}
      onRetry={() => void rules.refetch()}
    >
      <div className="start-figure">
        <span className="start-big">{format.number(enabled)}</span>
        <span className="start-quiet">{plural(enabled, copy.enabled)}</span>
      </div>
      <p className="start-quiet start-card__line">
        {latest?.lastRun
          ? interpolate(copy.lastRun, { name: latest.name, when: format.relativeTime(latest.lastRun.firedAt) })
          : copy.neverRan}
      </p>
    </StartTile>
  );
}
