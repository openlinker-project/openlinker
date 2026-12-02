/**
 * The bench's two empty states (#2416, `W3b-3`, story B3)
 *
 * *"Nothing to pack right now"* and *"routing is not switched on, so this bench
 * will never receive work"* are DIFFERENT FACTS, and the whole point of this
 * component is that they never render as the same screen.
 *
 * Conflating them is what makes a working bench look broken: a packer staring
 * at an empty page cannot tell whether to wait or to fetch a supervisor, and
 * the second state does not resolve by waiting however long they do it.
 *
 * The second names its remedy, per B3. It points at the settings page that says
 * who carries work out, because *that* is the missing fact — creating a stock
 * location is a different setup step and would not make a parcel arrive here.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useIsAdmin, usePermission } from '../../../shared/auth/use-permission';
import { useBenchMetricsQuery } from '../hooks/use-bench-activity-query';
import { interpolate, useMessages } from '../../../shared/i18n';
import { BenchIcon } from './bench-icons';

export interface BenchWorkEmptyProps {
  /**
   * Whether work can reach this bench at all.
   *
   * The caller passes the server's answer rather than inferring one from an
   * empty array — an empty array is exactly what both states look like, which
   * is the confusion this component exists to remove.
   */
  readonly routingReady: boolean;
  /** Why not, when it cannot (#4374): `no-oms-connection`, `no-packing-connection` or `routing-off`. */
  readonly reason?: string | null;
  /** The answer row, which sits inside the card as in the mockup. */
  readonly children?: ReactNode;
}

export function BenchWorkEmpty({
  routingReady,
  reason = null,
  children = null,
}: BenchWorkEmptyProps): ReactElement {
  const isAdmin = useIsAdmin();
  const copy = useMessages('bench').work;
  const staff = usePermission('orders:write');
  const metrics = useBenchMetricsQuery({ enabled: staff });

  if (routingReady) {
    return (
      <section
        className="bench-stage bench-empty"
        aria-labelledby="bench-nobox-title"
        data-testid="bench-work-empty-idle"
      >
        {/* Says the pipe is healthy, which is the fact that distinguishes this
            screen from the other one. It leads, as in the mockup, so it is the
            first thing read. */}
        <p className="bench-eyebrow">{copy.emptyIdle.reassurance}</p>
        <h2 id="bench-nobox-title">{copy.emptyIdle.title}</h2>
        <p className="bench-empty__p">{copy.emptyIdle.body}</p>
        {staff && metrics.data !== undefined ? (
          <p className="bench-fine" data-testid="bench-empty-packed-today">
            {interpolate(copy.emptyIdle.packedToday, { n: metrics.data.packedToday })}
          </p>
        ) : null}
        {children}
      </section>
    );
  }

  // The OMS itself is off (#4374): "packing is switched off", with the setup action for an
  // admin and a pointer to the supervisor for everyone else. An unrouted install seen by an
  // admin with no stated reason reads the same way, since setup is the remedy either way.
  if (reason === 'no-oms-connection' || reason === 'routing-off' || (isAdmin && reason !== 'no-packing-connection')) {
    return (
      <section
        className="bench-stage bench-block"
        aria-labelledby="bench-nobox-title"
        data-testid="bench-work-empty-not-set-up"
      >
        <span className="bench-block__ic">
          <BenchIcon.Pause size={26} />
        </span>
        <h2 id="bench-nobox-title">{copy.emptyNotSetUpAdmin.title}</h2>
        <p>{copy.emptyNotSetUpAdmin.body}</p>
        {isAdmin ? (
          <Link
            className="bench-btn bench-btn--primary bench-btn--lg"
            to="/settings/packing"
            data-testid="link-setup-oms"
          >
            {copy.emptyNotSetUpAdmin.action}
          </Link>
        ) : (
          <p className="bench-fine">{copy.emptyNotSetUpAdmin.showSupervisor}</p>
        )}
        {children}
      </section>
    );
  }

  return (
    <section
      className="bench-stage bench-block"
      aria-labelledby="bench-nobox-title"
      data-testid="bench-work-empty-not-routed"
    >
      <span className="bench-block__ic">
        <BenchIcon.Info size={26} />
      </span>
      <h2 id="bench-nobox-title">{copy.emptyNotRouted.title}</h2>
      <p>{copy.emptyNotRouted.body}</p>
      <p className="bench-fine">
        <b>{copy.emptyNotRouted.remedyTitle}: </b>
        {copy.emptyNotRouted.remedyBody}
      </p>
      {isAdmin ? (
        <Link
          className="bench-btn bench-btn--quiet"
          to="/settings/packing"
          data-testid="link-packing-setup"
        >
          {copy.emptyNotRouted.remedyLink}
        </Link>
      ) : null}
      {children}
    </section>
  );
}
