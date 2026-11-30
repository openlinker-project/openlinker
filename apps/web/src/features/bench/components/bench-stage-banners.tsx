/**
 * The banners above the stage (#4354)
 *
 * Offline, told apart by cause (`link-down`: this terminal has no network;
 * `server-unreachable`: the network is fine and OpenLinker does not answer), each
 * with "no connection since HH:MM" and the last scan that was saved; and the
 * collision banner when somebody else also has this parcel open. Scans are
 * refused out loud while offline and nothing is queued.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, type ReactElement } from 'react';

import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { Alert } from '../../../shared/ui/alert';
import type { BenchActivityEntry } from '../api/bench-parcel.types';
import type { BenchConnectivity } from '../hooks/use-bench-reachability';

export interface BenchStageBannersProps {
  readonly connectivity: BenchConnectivity;
  /** The newest-first activity of this parcel, for "last saved scan". */
  readonly activity: readonly BenchActivityEntry[];
  /** Display names of the other people who have this parcel open. */
  readonly others: readonly string[];
  readonly now?: () => Date;
}

function clock(at: Date): string {
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function BenchStageBanners({
  connectivity,
  activity,
  others,
  now = () => new Date(),
}: BenchStageBannersProps): ReactElement | null {
  const copy = useMessages('bench').stage.banners;
  const parcelCopy = useMessages('bench').parcel;
  const plural = usePlural();
  const format = useFormat();
  const since = useRef<Date | null>(null);
  const offline = connectivity !== 'ok';
  useEffect(() => {
    since.current = offline ? (since.current ?? now()) : null;
  }, [offline, now]);

  const lastSaved = activity.find((entry) => entry.kind === 'verified');
  return (
    <>
      {offline ? (
        <Alert
          tone="warning"
          title={connectivity === 'link-down' ? copy.linkDownTitle : copy.serverTitle}
          data-testid="bench-offline-banner"
        >
          <p>
            {interpolate(copy.since, { time: clock(since.current ?? now()) })}{' '}
            {parcelCopy.unreachable.body}
          </p>
          <p>{parcelCopy.unreachable.whatToDo}</p>
          {lastSaved === undefined ? null : (
            <p>
              {interpolate(copy.lastSaved, {
                name: lastSaved.name ?? '',
                time: clock(new Date(lastSaved.at)),
              })}
            </p>
          )}
        </Alert>
      ) : null}
      {others.length === 0 ? null : (
        <Alert tone="info" title={parcelCopy.collision.title} data-testid="bench-collision">
          {plural(others.length, parcelCopy.collision.body, { who: format.list(others) })}
        </Alert>
      )}
    </>
  );
}
