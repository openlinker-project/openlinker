/**
 * Start page (#4553)
 *
 * The landing page at `/`: today's order flow with the problems under the
 * stage they block, then one tile per area (connections, sales, catalogue,
 * automations). Every link sits on a fact; the page never lists pages, which
 * is the sidebar's job. Each tile loads and fails on its own, and a failed read
 * shows a retry, never a zero. A deployment with no connection at all gets the
 * first-steps list instead.
 *
 * @module pages/start
 */
import { useMemo, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { PageLayout } from '@openlinker/ui';
import { useAnalyticsTrustQuery } from '../../features/analytics';
import { useOmsRoutingState } from '../../features/fulfillment-authority';
import { useConnectionsQuery } from '../../features/connections';
import { useCustomersCountQuery } from '../../features/customers';
import { useListingsCountQuery } from '../../features/listings';
import { useOrderPipelineSummaryQuery } from '../../features/orders';
import { useReturnsQuery } from '../../features/returns';
import { useSalesDocumentQueueSummaryQuery } from '../../features/sales-documents';
import { useSyncJobsQuery } from '../../features/sync-jobs';
import { usePermission } from '../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { capitalize, localDay, localWeekStart, START_REFRESH_MS } from './start-page.lib';
import { isBrokenConnection, liveConnections, StartTile, tileState } from './start-tile';
import { AutomationsTile, CatalogTile, ConnectionsTile, SalesTile } from './start-tiles';
import { useNow } from './use-now';
import './start-page.css';

export function StartPage(): ReactElement {
  const copy = useMessages('start');
  const plural = usePlural();
  const now = useNow(START_REFRESH_MS);
  // Keyed on the local day, so the windows move at midnight and stay put in between.
  const dayStart = localDay(now).start.getTime();
  const today = useMemo(() => localDay(new Date(dayStart)), [dayStart]);
  const format = useFormat();

  const connections = useConnectionsQuery(undefined, { refetchInterval: START_REFRESH_MS });
  const pipeline = useOrderPipelineSummaryQuery(
    { from: today.start.toISOString(), to: today.end.toISOString() },
    { refetchInterval: START_REFRESH_MS },
  );
  const trust = useAnalyticsTrustQuery();
  const deadJobs = useSyncJobsQuery({ status: 'dead' }, { limit: 1 }, { refetchInterval: START_REFRESH_MS });
  const listings = useListingsCountQuery({ includeLifecycleCounts: true });

  // "as of" names when the order counts were read, not the clock: a failed refetch must not move it.
  const asOf = pipeline.dataUpdatedAt > 0 ? new Date(pipeline.dataUpdatedAt) : now;
  const day = capitalize(format.longDate(now.toISOString()));
  const dateText = `${day}, ${interpolate(copy.description.asOf, { time: format.time(asOf.toISOString()) })}`;

  const fresh = connections.isSuccess && liveConnections(connections.data).length === 0;

  // The sentence counts only what the page itself shows as a problem, and only
  // once every read behind it answered: "nothing is waiting" from a failed read is false.
  let description = interpolate(copy.description.date, { date: dateText });
  if (fresh) {
    description = plural(SETUP_STEPS.length - 1, copy.description.setup, { date: dateText });
  } else if (connections.isSuccess && pipeline.isSuccess && deadJobs.isSuccess && listings.isSuccess) {
    const brokenConnections = liveConnections(connections.data).filter(isBrokenConnection).length;
    const urgent = (pipeline.data.failed > 0 ? 1 : 0) + brokenConnections + (deadJobs.data.total > 0 ? 1 : 0);
    const warnings = (pipeline.data.dueToday > 0 ? 1 : 0) + ((listings.data.lifecycleCounts?.Invalid ?? 0) > 0 ? 1 : 0);
    const tasks = urgent + warnings;
    if (tasks === 0) description = interpolate(copy.description.clear, { date: dateText });
    else if (urgent === 0)
      description = interpolate(copy.description.withTasks, { date: dateText, tasks: plural(tasks, copy.description.tasks) });
    else
      description = interpolate(copy.description.withUrgent, {
        date: dateText,
        tasks: plural(tasks, copy.description.tasks),
        urgent: plural(urgent, copy.description.urgent),
      });
  }

  return (
    <PageLayout title={copy.title} description={description}>
      {fresh ? (
        <Setup />
      ) : (
        <div className="start-page" data-tour="start-page">
          <OrdersCard pipeline={pipeline} now={now} asOf={asOf} />
          <ConnectionsTile connections={connections} trust={trust} deadJobs={deadJobs} />
          <SalesTile now={now} />
          <CatalogTile listings={listings} connections={connections} />
          <AutomationsTile />
        </div>
      )}
    </PageLayout>
  );
}

/* ---------- Zamówienia z dziś ---------- */

type PipelineQuery = ReturnType<typeof useOrderPipelineSummaryQuery>;

function OrdersCard({ pipeline, now, asOf }: { pipeline: PipelineQuery; now: Date; asOf: Date }): ReactElement {
  const copy = useMessages('start').orders;
  const plural = usePlural();
  const format = useFormat();
  const canPack = usePermission('bench:write');
  // The bench only exists with OMS routing on: same gate as its sidebar entry
  // (bench:read + routing not off), so a routing-off install is sent to the orders list instead.
  const canSeeBench = usePermission('bench:read');
  const routing = useOmsRoutingState({ enabled: canSeeBench });
  const benchOpen = canSeeBench && (routing === 'on' || routing === 'unreadable');
  const weekStart = localWeekStart(now).toISOString();
  const returns = useReturnsQuery({}, { limit: 1, offset: 0 });
  const documents = useSalesDocumentQueueSummaryQuery();
  const customers = useCustomersCountQuery({ firstOrderFrom: weekStart });

  const data = pipeline.data;
  const total = data ? data.new + data.toPack + data.packed + data.shipped + data.delivered + data.failed : 0;
  const stages: { key: keyof typeof copy.stages; count: number; to: string | null; note?: ReactNode }[] = data
    ? [
        {
          key: 'new',
          count: data.new,
          to: '/orders',
          note:
            data.failed > 0 ? (
              <Link to="/orders/failed" className="start-tonelink" data-tone="error">
                {plural(data.failed, copy.failed)}
              </Link>
            ) : null,
        },
        {
          key: 'toPack',
          count: data.toPack,
          // Without the bench the stage is always 0, so it links nowhere rather than to an unrelated list.
          to: benchOpen ? '/bench' : null,
          note:
            data.dueToday > 0 ? (
              <Link to="/orders/dispatch-risk" className="start-tonelink" data-tone="warning">
                {plural(data.dueToday, copy.dueToday)}
              </Link>
            ) : null,
        },
        { key: 'packed', count: data.packed, to: '/shipments' },
        { key: 'shipped', count: data.shipped, to: '/shipments' },
        { key: 'delivered', count: data.delivered, to: '/shipments' },
      ]
    : [];

  const needsReceiving = returns.data?.segmentCounts?.bySegment.needs_receiving;
  const waitingDocuments = documents.data?.waiting;
  const newCustomers = customers.data?.total;

  return (
    <StartTile
      className="start-orders"
      title={copy.title}
      titleTo="/orders"
      headingId="start-orders-title"
      state={tileState(pipeline)}
      onRetry={() => void pipeline.refetch()}
      aside={
        <div className="start-orders__actions">
          <span className="start-quiet">{plural(total, copy.totalUntil, { time: format.time(asOf.toISOString()) })}</span>
          {canPack && benchOpen && data && data.toPack > 0 ? (
            <Link to="/bench" className="button button--primary button--sm">
              {interpolate(copy.pack, { n: format.number(data.toPack) })}
            </Link>
          ) : null}
        </div>
      }
    >
      <ol className="start-pipe">
        {stages.map((stage) => (
          <li key={stage.key} className="start-pipe__stage">
            {stage.to ? (
              <Link to={stage.to} className="start-pipe__link">
                <span className="start-pipe__label">{copy.stages[stage.key]}</span>
                <span className="start-big">{format.number(stage.count)}</span>
              </Link>
            ) : (
              <span className="start-pipe__link start-pipe__link--static">
                <span className="start-pipe__label">{copy.stages[stage.key]}</span>
                <span className="start-big">{format.number(stage.count)}</span>
              </span>
            )}
            <span className="start-pipe__note">{stage.note}</span>
          </li>
        ))}
      </ol>
      <ul className="start-links">
        <li>
          <Link to="/returns?segment=needs_receiving" className="start-link">
            {needsReceiving === undefined ? copy.returns : interpolate(copy.returnsFact, { n: format.number(needsReceiving) })}
          </Link>
        </li>
        <li>
          <Link to="/sales-documents" className="start-link">
            {waitingDocuments === undefined
              ? copy.salesDocuments
              : interpolate(copy.salesDocumentsFact, { n: format.number(waitingDocuments) })}
          </Link>
        </li>
        <li>
          <Link to="/customers" className="start-link">
            {newCustomers === undefined ? copy.customers : plural(newCustomers, copy.customersFact)}
          </Link>
        </li>
      </ul>
    </StartTile>
  );
}

/* ---------- nowa instalacja ---------- */

const SETUP_STEPS = [
  { key: 'account', to: null },
  { key: 'shop', to: '/adapters' },
  { key: 'marketplace', to: '/adapters' },
  { key: 'salesDocuments', to: '/settings/sales-documents' },
  { key: 'carrier', to: '/connections' },
] as const;

function Setup(): ReactElement {
  const copy = useMessages('start').setup;
  const canWrite = usePermission('connections:write');
  // Only the account exists on a fresh install, so the next step is always the first one after it.
  const next = 1;
  return (
    <section className="start-setup" aria-labelledby="start-setup-title">
      <h2 className="start-card__title" id="start-setup-title">
        {copy.title}
      </h2>
      <ol className="start-setup__list">
        {SETUP_STEPS.map((step, index) => {
          const stepCopy = copy.steps[step.key];
          const done = step.to === null;
          return (
            <li
              key={step.key}
              className="start-step"
              data-done={done ? '' : undefined}
              data-next={index === next ? '' : undefined}
            >
              <span className="start-step__mark" aria-hidden="true">
                {done ? null : index + 1}
              </span>
              <span className="start-step__text">
                <span className="start-step__label">{stepCopy.title}</span>
                <span className="start-step__reason">{stepCopy.detail}</span>
              </span>
              {step.to !== null && canWrite && 'cta' in stepCopy ? (
                <Link to={step.to} className={`button button--${index === next ? 'primary' : 'secondary'}`}>
                  {stepCopy.cta}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
