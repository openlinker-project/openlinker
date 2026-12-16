/**
 * Start page cards below the order flow (#4553)
 *
 * Connections and sync lists only what is broken, each row with a cross that
 * explains itself on hover, and disappears when nothing is. The help card shows
 * three guides from the Help page, opening the same drawers in place.
 *
 * @module pages/start
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { PopoverOnHover } from '@openlinker/ui';
import type { useAnalyticsTrustQuery } from '../../features/analytics';
import type { Connection } from '../../features/connections';
import { resolvePlatformShortLabel } from '../../features/mappings';
import type { useSyncJobsQuery } from '../../features/sync-jobs';
import { usePermission } from '../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';
import { GuideShortcutOff } from '../../shared/ui/guide-drawer';
import { HelpCard, useHelpEntries } from '../help/help-entries';
import { isBrokenConnection, liveConnections, StartTile, tileState } from './start-tile';

type TrustQuery = ReturnType<typeof useAnalyticsTrustQuery>;
type JobsQuery = ReturnType<typeof useSyncJobsQuery>;
type ConnectionsQuery = { data?: Connection[]; isError: boolean; isPending: boolean; error?: unknown; refetch: () => unknown };

/* ---------- Połączenia i synchronizacja ---------- */

/** A red cross that opens "what is wrong" as label-over-value pairs; pairs without data are left out. */
function ProblemIcon({ title, pairs }: { title: string; pairs: [string, string | null | undefined][] }): ReactElement {
  const copy = useMessages('start').connections;
  const shown = pairs.filter((pair): pair is [string, string] => Boolean(pair[1]));
  return (
    <PopoverOnHover
      title={title}
      width={300}
      trigger={(props) => (
        <button type="button" className="start-bad" aria-label={interpolate(copy.problemLabel, { title })} {...props}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="m3 3 6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      )}
    >
      {shown.length > 0 ? (
        <dl className="start-why">
          {shown.map(([label, value]) => [<dt key={`${label}-t`}>{label}</dt>, <dd key={`${label}-d`}>{value}</dd>])}
        </dl>
      ) : null}
    </PopoverOnHover>
  );
}

export function ConnectionsTile({
  connections,
  trust,
  deadJobs,
}: {
  connections: ConnectionsQuery;
  trust: TrustQuery;
  deadJobs: JobsQuery;
}): ReactElement | null {
  const copy = useMessages('start').connections;
  const plural = usePlural();
  const format = useFormat();
  const platforms = usePlatforms();
  const canReauth = usePermission('connections:write');
  // Trust only adds the last-order time to a broken row; its failure must not hide the row.
  const state = tileState(connections, deadJobs);
  const broken = liveConnections(connections.data ?? []).filter(isBrokenConnection);
  const dead = deadJobs.data?.total ?? 0;
  // Newest first (the list read's order), so its error is the latest one.
  const latestDead = deadJobs.data?.items[0];
  const seenById = new Map((trust.data?.connections ?? []).map((c) => [c.connectionId, c]));

  // Loading or refused tells nothing about a problem; a ready read with nothing broken has nothing to say.
  if (state === 'loading' || state === 'denied') return null;
  if (state === 'ready' && broken.length === 0 && dead === 0) return null;

  return (
    <StartTile
      className="start-conn-tile"
      title={copy.title}
      titleTo="/connections"
      headingId="start-conn-title"
      state={state}
      onRetry={() => {
        if (connections.isError) void connections.refetch();
        if (deadJobs.isError) void deadJobs.refetch();
      }}
    >
      <ul className="start-conns">
        {broken.map((row) => {
          const lastOrder = seenById.get(row.id)?.lastOrderIngestedAt;
          return (
            <li key={row.id} className="start-conn" data-tone="error">
              <span className="start-conn__name">
                <ProblemIcon
                  title={interpolate(row.status === 'needs_reauth' ? copy.reauthTitle : copy.errorTitle, { name: row.name })}
                  pairs={[
                    [copy.why.reason, row.status === 'needs_reauth' ? copy.reasonReauth : null],
                    [
                      copy.why.effect,
                      interpolate(row.enabledCapabilities.includes('OrderSource') ? copy.effectOrders : copy.effectSync, {
                        name: row.name,
                      }),
                    ],
                    [copy.why.lastOrder, lastOrder ? format.relativeTime(lastOrder) : null],
                  ]}
                />
                {row.name}
                <span className="start-conn__kind">{resolvePlatformShortLabel(platforms, row.platformType)}</span>
              </span>
              {canReauth ? (
                <Link to={`/connections/${row.id}`} className="button button--primary button--sm">
                  {copy.reauth}
                </Link>
              ) : (
                <span className="start-quiet">{copy.needsSignIn}</span>
              )}
            </li>
          );
        })}
        {dead > 0 ? (
          <li className="start-conn" data-tone="error">
            <span className="start-conn__name">
              <ProblemIcon
                title={plural(dead, copy.jobsTitle)}
                pairs={[
                  [copy.why.latest, latestDead ? format.relativeTime(latestDead.updatedAt) : null],
                  [copy.why.lastError, latestDead?.lastError],
                ]}
              />
              {copy.jobs}
              <span className="start-conn__kind">{copy.jobsKind}</span>
            </span>
            <Link to="/jobs-logs?status=dead" className="button button--secondary button--sm">
              {interpolate(copy.jobsCheck, { n: format.number(dead) })}
            </Link>
          </li>
        ) : null}
      </ul>
    </StartTile>
  );
}

/* ---------- Pomoc ---------- */

/** The Help page's guides Start shows, by id, in this order. */
const START_HELP_IDS = ['bundles', 'gifts-list', 'gifts-returns'] as const;

/** Three order and product guides, in the Help page's own card. */
export function HelpTile(): ReactElement {
  const copy = useMessages('start').help;
  const app = useMessages('app');
  const { entries } = useHelpEntries();
  const guides = START_HELP_IDS.flatMap((id) => entries.filter((entry) => entry.id === id));

  return (
    <section className="start-card start-help" aria-labelledby="start-help-title">
      <div className="start-card__head">
        <h2 className="start-card__title">
          <Link id="start-help-title" to="/help" className="start-card__title-link">
            {copy.title}
          </Link>
        </h2>
        <Link to="/help" className="start-link">
          {copy.all}
        </Link>
      </div>
      {/* Three guides on one page must not all claim the guide keyboard shortcut. */}
      <GuideShortcutOff>
        <div className="help-page__grid start-help__grid">
          {guides.map((guide) => (
            <div key={guide.id} className="start-help__item">
              <HelpCard entry={guide} openLabel={app.help.open} testIdPrefix="start-help" />
            </div>
          ))}
        </div>
      </GuideShortcutOff>
    </section>
  );
}
