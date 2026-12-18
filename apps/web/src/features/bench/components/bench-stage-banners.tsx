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
import type { BenchActivityEntry } from '../api/bench-parcel.types';
import type { BenchConnectivity } from '../hooks/use-bench-reachability';
import { BenchIcon } from './bench-icons';

export interface BenchStageBannersProps {
  readonly connectivity: BenchConnectivity;
  /** The newest-first activity of this parcel, for "last saved scan". */
  readonly activity: readonly BenchActivityEntry[];
  /** The last scan this client saw accepted, for when the activity feed is empty or older. */
  readonly lastWrite?: { readonly name: string; readonly at: Date } | null;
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
  lastWrite = null,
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

  const fromFeed = activity.find((entry) => entry.kind === 'verified');
  const feedAt = fromFeed === undefined ? null : new Date(fromFeed.at);
  const lastSaved =
    lastWrite !== null && (feedAt === null || lastWrite.at > feedAt)
      ? { name: lastWrite.name, at: lastWrite.at.toISOString() }
      : fromFeed;
  const connection = useMessages('bench').connectivity.connectivity;
  return (
    <>
      {offline ? (
        <div className="bench-banner" role="alert" data-testid="bench-offline-banner">
          <BenchIcon.Wifi size={18} />
          <span>
            <b>{connectivity === 'link-down' ? copy.linkDownTitle : copy.serverTitle}</b>
            <small>
              {connectivity === 'link-down'
                ? connection.linkDown.detail
                : connection.serverUnreachable.detail}
            </small>
            <small>
              {interpolate(copy.since, { time: clock(since.current ?? now()) })} {copy.putAside}
              {lastSaved === undefined
                ? ''
                : ` ${interpolate(copy.lastSaved, {
                    name: lastSaved.name ?? '',
                    time: clock(new Date(lastSaved.at)),
                  })}`}
            </small>
          </span>
        </div>
      ) : null}
      {others.length === 0 ? null : (
        <div className="bench-banner bench-banner--info" role="status" data-testid="bench-collision">
          <BenchIcon.User size={18} />
          <span>
            <b>{parcelCopy.collision.title}</b>
            <small>{plural(others.length, parcelCopy.collision.body, { who: format.list(others) })}</small>
          </span>
        </div>
      )}
    </>
  );
}
