/**
 * The bench's queue (#4345; grown from the work list of #2416 / #3416)
 *
 * What a packer reads off the left column while their hands are in the box:
 * three tabs (Mine / Free / On hold, or Assigned for staff), a search that finds
 * a parcel by order number or buyer, and a footer that claims the next task. The
 * list is the routing's own dispatch, never a deadline-derived queue.
 *
 * ## Scans are not read here
 *
 * ADR-088 amends D11: an order-number scan opens a parcel, but that is the
 * stage's job (`BenchNoBox`), not this list's. The queue only narrows its search
 * when the stage tells it several parcels matched.
 *
 * ## Opening a row never reshuffles the list
 *
 * Order is expedited first, then nearest deadline, and depends on nothing about
 * which parcel is open.
 *
 * ## No links out of the flow (C2)
 *
 * There is no anchor and no router link in this subtree.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';

import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess, usePermission } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { getMessages, interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Alert } from '@openlinker/ui';
import { useDemoMode } from '../../system';
import type { BenchWork } from '../api/bench-work.types';
import { useBenchOpenBox, useBenchParcelClosed } from '../hooks/bench-open-box-context';
import { useBenchPackedTodayQuery, useBenchMetricsQuery } from '../hooks/use-bench-activity-query';
import {
  useBenchClaimMutation,
  useBenchClaimNextMutation,
} from '../hooks/use-bench-claim-mutation';
import { useBenchUnlabelledQuery } from '../hooks/use-bench-documents-query';
import { useBenchExpediteMutation } from '../hooks/use-bench-expedite-mutation';
import { useBenchSalesSpace } from '../hooks/bench-sales-space-context';
import { useBenchInteractive } from '../hooks/use-bench-interactive';
import { useBenchWorkQuery } from '../hooks/use-bench-work-query';
import { useBenchKeymap } from '../hooks/use-bench-keymap';
import { describeBenchParcel } from '../lib/bench-parcel-label';
import { compareQueueOrder, describeQueueDeadline } from '../lib/bench-queue-deadline';
import {
  groupBenchWork,
  hasNothingToPack,
  inBenchSalesSpace,
  matchesBenchSearch,
  matchesBenchTextSearch,
} from '../lib/bench-work-presentation';
import { BenchIcon } from './bench-icons';
import { BenchPersonFilter, initialsOf } from './bench-person-filter';
import { BenchQueueRow } from './bench-queue-row';
import { BenchSalesSpaceFilter } from './bench-sales-space-filter';
import { usePackersQuery } from '../../users';
import { OrderNumber } from '../../orders';

export interface BenchQueueProps {
  /** Injected in tests so deadline phrasing is deterministic. */
  readonly now?: Date;
  readonly onOpenParcel?: (workId: string) => void;
  /** The parcel on the stage, so its row is marked. */
  readonly activeWorkId?: string | null;
  /** Folds the column to a rail; absent where there is no rail (drawer, sheet). */
  readonly onCollapse?: () => void;
  /** Narrows the search to this text when `nonce` changes (several parcels matched a scan). */
  readonly searchSeed?: { readonly value: string; readonly nonce: number };
}

type QueueTab = 'mine' | 'free' | 'hold';

/** Past this many free rows the list is grouped by deadline. */
const GROUP_FROM = 20;
/** The most rows the free tab draws; the rest is said, not hidden. */
const FREE_CAP = 50;

/**
 * Which sentence a refused claim gets - "take next task" or a direct claim.
 *
 * `not-claimable` is the standing ADR-074 lock (retrying changes nothing); the
 * rest is a lost race a retry can win. An unrecognised reason reads as the race:
 * not knowing the word is not evidence of a lock or an empty queue.
 */
function claimRefusalNotice(reason: string | null): string {
  const tabs = getMessages('bench').work.tabs;
  if (reason === 'held') return tabs.takeNextHeld;
  if (reason === 'cancelled') return tabs.takeNextCancelled;
  if (reason === 'not-claimable') return tabs.takeNextLocked;
  return tabs.takeNextTaken;
}

function useNow(injected: Date | undefined): Date {
  const [now, setNow] = useState(() => injected ?? new Date());
  useEffect(() => {
    if (injected !== undefined) return undefined;
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => {
      window.clearInterval(id);
    };
  }, [injected]);
  return injected ?? now;
}

export function BenchQueue({
  now: injectedNow,
  onOpenParcel,
  activeWorkId = null,
  onCollapse,
  searchSeed,
}: BenchQueueProps): ReactElement {
  const copy = useMessages('bench');
  const queueCopy = copy.queue;
  const workCopy = copy.work;
  const plural = usePlural();
  const now = useNow(injectedNow);
  const query = useBenchWorkQuery();
  const unlabelledQuery = useBenchUnlabelledQuery();
  const packedTodayQuery = useBenchPackedTodayQuery();
  const expedite = useBenchExpediteMutation();
  const claim = useBenchClaimMutation();
  const claimNext = useBenchClaimNextMutation();
  const demoMode = useDemoMode();
  // `bench:write` (not `orders:write`) gates claiming: a packer holds it, and the
  // claim routes accept a packer (#3424). Expedite is the opposite - the route is
  // admin/operator only - so it is gated on `orders:write` (#4347).
  const write = useWriteAccess('bench:write', demoMode);
  const staff = usePermission('orders:write');
  const canExpedite = useWriteAccess('orders:write', demoMode).canWrite;
  const interactive = useBenchInteractive();
  const openBox = useBenchOpenBox();
  const parcelClosed = useBenchParcelClosed();
  const metrics = useBenchMetricsQuery({ enabled: staff });

  const [search, setSearch] = useState('');
  useEffect(() => {
    if (searchSeed !== undefined) setSearch(searchSeed.value);
  }, [searchSeed?.nonce]);
  const [tab, setTab] = useState<QueueTab>('mine');
  const [person, setPerson] = useState<string | null>(null);
  // Names for the assignee badges; staff only, so a packer never reads the roster.
  const roster = usePackersQuery({ enabled: staff }).data?.packers ?? [];
  const [showLog, setShowLog] = useState(false);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  const takeNextRef = useRef<() => void>(() => undefined);

  const nothingOpenRef = useRef(true);
  // "N" takes the next task, only with nothing open or the box closed (the
  // keycap says so). Through the shared keymap, so a letter inside a scanner
  // burst never claims a parcel.
  useBenchKeymap(
    {
      n: () => {
        if (nothingOpenRef.current) takeNextRef.current();
      },
    },
    interactive && write.canWrite
  );

  const { salesSpaceId } = useBenchSalesSpace();
  const allWorks = useMemo(() => query.data?.works ?? [], [query.data]);
  const works = useMemo(() => inBenchSalesSpace(allWorks, salesSpaceId), [allWorks, salesSpaceId]);
  const { toPack, doNotPack } = useMemo(() => groupBenchWork(works), [works]);
  const matches = (rows: readonly BenchWork[]): BenchWork[] =>
    rows.filter((work) => matchesBenchSearch(work, search)).sort(compareQueueOrder);
  // Staff see everyone's assigned parcels; the mock lists their own first and
  // only then the others', each group in due order.
  const ownFirst = (rows: BenchWork[]): BenchWork[] => [
    ...rows.filter((work) => work.assignmentState === 'mine'),
    ...rows.filter((work) => work.assignmentState !== 'mine'),
  ];

  const mineRows = useMemo(
    () =>
      ownFirst(
        matches(
          toPack.filter(
            (work) =>
              (staff
                ? work.assignmentState === 'mine' || work.assignmentState === 'assigned-other'
                : work.assignmentState === 'mine') &&
              (person === null || work.assignedToUserId === person)
          )
        )
      ).sort(
        // The mock lists the viewer's OWN rows before the ones assigned to others.
        (a, b) =>
          Number(a.assignmentState !== 'mine') - Number(b.assignmentState !== 'mine')
      ),
    [toPack, search, staff, person]
  );
  const freeAll = useMemo(
    () => toPack.filter((work) => work.assignmentState === 'unassigned'),
    [toPack]
  );
  const freeRows = useMemo(
    () => matches(freeAll),
    [freeAll, search]
  );
  const holdRows = useMemo(
    () => matches(doNotPack),
    [doNotPack, search]
  );
  const assignedRows = toPack.filter((work) =>
    staff
      ? work.assignmentState === 'mine' || work.assignmentState === 'assigned-other'
      : work.assignmentState === 'mine'
  );
  const mineCount = assignedRows.filter(
    (work) => person === null || work.assignedToUserId === person
  ).length;
  const assignedCounts: Record<string, number> = {};
  for (const work of assignedRows) {
    const id = work.assignedToUserId;
    if (id !== null && id !== undefined) assignedCounts[id] = (assignedCounts[id] ?? 0) + 1;
  }
  const assigneeOf = (work: BenchWork): { name: string; initials: string } | null => {
    if (!staff || work.assignedToUserId === null || work.assignedToUserId === undefined) return null;
    const found = roster.find((p) => p.id === work.assignedToUserId);
    return found === undefined ? null : { name: found.username, initials: initialsOf(found.username) };
  };

  const unlabelled = unlabelledQuery.data?.parcels ?? [];
  // The API answers for the whole bench; "Yours packed today" is the packer's own.
  const packedAll = packedTodayQuery.data?.works ?? [];
  const packedToday = staff ? packedAll : packedAll.filter((row) => row.mine);
  const packedTotal = staff
    ? (packedTodayQuery.data?.total ?? packedToday.length)
    : packedToday.length;
  const visibleLog = packedToday.filter((row) =>
    matchesBenchTextSearch(row.orderReference, row.buyerName, search)
  );

  // Only on the FIRST load, never on a background refetch: keying on a pending
  // query would blank the search field mid-word on every 30 s poll.
  const loading = query.data === undefined && query.isPending;
  const failed = query.error !== null && query.data === undefined;

  const takeNextTask = (): void => {
    setMessage(null);
    claimNext.mutate(undefined, {
      // The mockup says a failed take-next the way it says a lost race: in the same box above the button.
      onError: () => {
        setMessage({ text: workCopy.tabs.claimFailed, warn: true });
      },
      onSuccess: (result) => {
        if (result.outcome === 'nothing-to-claim') {
          setMessage({ text: workCopy.tabs.takeNextEmpty, warn: true });
        } else if (result.outcome === 'refused') {
          setMessage({ text: claimRefusalNotice(result.reason), warn: true });
        } else if (result.parcel !== null) {
          setMessage({
            text: interpolate(workCopy.tabs.tookNext, {
              parcel: describeBenchParcel(
                copy.parcelRef,
                result.parcel.orderReference,
                result.parcel.buyerName
              ),
            }),
            warn: false,
          });
        }
      },
    });
  };
  takeNextRef.current = takeNextTask;

  const claimRow = (target: BenchWork): void => {
    setMessage(null);
    claim.mutate(target.workId, {
      onError: () => {
        setMessage({ text: workCopy.tabs.claimFailed, warn: true });
      },
      onSuccess: (result) => {
        // A refusal arrives as a 200, so `claim.error` stays null: say it here.
        if (result.outcome === 'refused') {
          setMessage({ text: claimRefusalNotice(result.reason), warn: true });
        } else {
          setMessage({
            text: interpolate(workCopy.tabs.claimedRow, {
              parcel: describeBenchParcel(copy.parcelRef, target.orderReference, target.buyerName),
            }),
            warn: false,
          });
        }
      },
    });
  };

  const routingReady = query.data?.routing.ready ?? true;
  // The same question the stage asks, so the two halves of the screen never disagree.
  const nothingToPack = hasNothingToPack(works, staff);
  const nothingAtAll = nothingToPack && unlabelled.length === 0;
  const nothingOpen = activeWorkId === null || parcelClosed;
  nothingOpenRef.current = nothingOpen;

  const openLabelFor = (work: BenchWork): string | null => {
    if (work.workId !== activeWorkId) return null;
    if (work.completedAt !== null) return queueCopy.row.done;
    if (parcelClosed) return queueCopy.row.closed;
    if (openBox === null) return null;
    return interpolate(queueCopy.row.open, { done: openBox.verified, total: openBox.total });
  };

  const row = (work: BenchWork, muted = false): ReactElement => (
    <BenchQueueRow
      key={work.workId}
      work={work}
      now={now}
      active={work.workId === activeWorkId && !muted}
      openLabel={openLabelFor(work)}
      muted={muted}
      assignee={assigneeOf(work)}
      canClaim={write.canWrite}
      canExpedite={canExpedite}
      claiming={claim.isPending}
      expediting={expedite.isPending}
      onOpen={onOpenParcel}
      onClaim={claimRow}
      onExpedite={(target, action) => {
        expedite.mutate({
          workId: target.workId,
          action,
          // From the row AS RENDERED - never re-read from the cache.
          expectedVersion: target.version,
        });
      }}
    />
  );

  const groupHead = (title: string, n: number): ReactElement => (
    <p className="bench-qgroup" key={`g-${title}`}>
      {title}
      <span>{n}</span>
    </p>
  );

  const renderFree = (): ReactElement => {
    const shown = freeRows.slice(0, FREE_CAP);
    const grouped = freeAll.length > GROUP_FROM;
    const bucketTitle = (bucket: number, time: string): string =>
      bucket === 0
        ? queueCopy.buckets.late
        : bucket === 1
          ? interpolate(queueCopy.buckets.today, { time })
          : bucket === 2
            ? queueCopy.buckets.later
            : bucket === 3
              ? queueCopy.buckets.tomorrow
              : queueCopy.buckets.none;
    let lastBucket: number | null = null;
    const children: ReactElement[] = [];
    for (const work of shown) {
      if (grouped) {
        const d = describeQueueDeadline(work.dispatchByAt, now);
        if (d.bucket !== lastBucket) {
          lastBucket = d.bucket;
          const inBucket = freeRows.filter(
            (other) => describeQueueDeadline(other.dispatchByAt, now).bucket === d.bucket
          ).length;
          children.push(groupHead(bucketTitle(d.bucket, '15:00'), inBucket));
        }
      }
      children.push(row(work));
    }
    return (
      <>
        {children}
        {freeRows.length > FREE_CAP || (query.data?.total ?? 0) > allWorks.length ? (
          <p className="bench-qmore" data-testid="bench-queue-cap">
            {queueCopy.cap}
          </p>
        ) : null}
      </>
    );
  };

  const searching = search.trim().length > 0;
  const visible = tab === 'mine' ? mineRows : tab === 'free' ? freeRows : holdRows;
  const tabs: readonly (readonly [QueueTab, string, number])[] = [
    ['mine', staff ? queueCopy.tabs.assigned : queueCopy.tabs.mine, mineCount],
    ['free', queueCopy.tabs.free, freeAll.length],
    ['hold', queueCopy.tabs.hold, doNotPack.length],
  ];

  return (
    <div className="bench-queue" data-testid="bench-work-list">
      <div className="bench-queue__head">
        <p className="bench-qlabel">{queueCopy.title}</p>
        {onCollapse === undefined ? null : (
          <button
            type="button"
            className="bench-link"
            onClick={onCollapse}
            aria-label={queueCopy.collapse}
            title={queueCopy.collapse}
          >
            <kbd className="bench-kbd">L</kbd>
          </button>
        )}
      </div>

      {staff && metrics.data !== undefined && !nothingToPack ? (
        <p className="bench-qstats" title={queueCopy.everyBenchTitle}>
          <b>{metrics.data.toPackAllBenches}</b> {queueCopy.everyBench}
        </p>
      ) : null}

      {staff && !hasNothingToPack(allWorks, staff) ? <BenchSalesSpaceFilter works={allWorks} /> : null}

      {staff && !nothingToPack ? (
        <BenchPersonFilter value={person} onChange={setPerson} counts={assignedCounts} />
      ) : null}

      <label className="bench-qsearch">
        <BenchIcon.Search size={15} />
        <input
          id="bench-search"
          type="search"
          inputMode="search"
          autoComplete="off"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          placeholder={queueCopy.searchPlaceholder}
          aria-label={queueCopy.searchLabel}
        />
      </label>

      <div className="bench-qtabs" role="tablist" title={queueCopy.tabs.orderTitle}>
        {tabs.map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key && !showLog}
            className="bench-qtab"
            onClick={() => {
              setTab(key);
              setShowLog(false);
            }}
          >
            {label}
            <span>{count}</span>
          </button>
        ))}
      </div>

      <div className="bench-queue__list" data-testid={`bench-tab-panel-${tab}`}>
        {expedite.error ? <Alert tone="warning">{workCopy.row.expediteFailed}</Alert> : null}
        {write.demoReadOnly ? <Alert tone="info">{demoReadOnlyActionMessage()}</Alert> : null}

        {loading ? (
          <p className="bench-queue__none">
            <span className="bench-spin" /> {queueCopy.loading}
          </p>
        ) : failed ? (
          <div className="bench-queue__none">
            <p>{queueCopy.loadFailed}</p>
            <p className="bench-fine">{describeApiError(query.error, 'bench')}</p>
            <button
              type="button"
              className="bench-btn bench-btn--quiet"
              onClick={() => {
                void query.refetch();
              }}
            >
              {queueCopy.retry}
            </button>
          </div>
        ) : nothingAtAll ? (
          <p className="bench-queue__none" data-testid="bench-queue-empty">
            {salesSpaceId !== null && allWorks.length > 0
              ? queueCopy.salesSpace.empty
              : routingReady
                ? queueCopy.noneEmpty
                : queueCopy.noneNotRouted}
          </p>
        ) : showLog ? (
          <>
            {groupHead(
              staff ? queueCopy.footer.logStaff : queueCopy.footer.logPacker,
              packedTotal
            )}
            {visibleLog.map((entry) => (
              <div key={entry.workId} className="bench-qlog" data-testid="bench-packed-today-row">
                <OrderNumber value={entry.orderReference} />
                <span>{entry.buyerName}</span>
                <time>{new Date(entry.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
              </div>
            ))}
            <p className="bench-fine bench-qmore">{queueCopy.footer.logNote}</p>
          </>
        ) : (
          <>
            {tab === 'hold' && visible.length > 0 ? (
              <p className="bench-queue__none bench-qnote">
                <BenchIcon.Pause size={13} />
                {staff ? queueCopy.hold.noteStaff : queueCopy.hold.notePacker}
              </p>
            ) : null}
            {searching && visible.length === 0 ? (
              <p className="bench-queue__none" data-testid="bench-search-no-matches">
                {queueCopy.noMatches}
              </p>
            ) : null}
            {tab === 'mine' ? visible.map((work) => row(work)) : null}
            {tab === 'free' ? renderFree() : null}
            {tab === 'hold' ? visible.map((work) => row(work, true)) : null}
            {tab === 'mine' && staff && !searching && unlabelled.length > 0 ? (
              <button
                type="button"
                className="bench-qinfo"
                onClick={() => {
                  onOpenParcel?.(unlabelled[0].workId);
                }}
              >
                <BenchIcon.Label size={15} />
                <span>
                  <b>
                    {plural(unlabelled.length, queueCopy.unlabelled.count)}
                  </b>
                  <small>{queueCopy.unlabelled.hint}</small>
                </span>
                <BenchIcon.Chevron size={14} />
              </button>
            ) : null}
          </>
        )}
      </div>

      <div className="bench-queue__cta">
        {message === null ? null : (
          <p className={`bench-qmsg${message.warn ? ' is-warn' : ''}`} role="status">
            {message.text}
          </p>
        )}
        {!nothingToPack && write.canWrite ? (
          <button
            type="button"
            className="bench-btn bench-btn--quiet bench-btn--wide"
            disabled={claimNext.isPending}
            onClick={takeNextTask}
          >
            {queueCopy.footer.takeNext}
            {nothingOpen ? <kbd className="bench-kbd">N</kbd> : null}
          </button>
        ) : null}
        <button
          type="button"
          className="bench-link bench-qtoday"
          aria-pressed={showLog}
          onClick={() => {
            setShowLog((value) => !value);
          }}
        >
          <BenchIcon.Clock size={13} />
          {showLog
            ? queueCopy.footer.back
            : interpolate(staff ? queueCopy.footer.todayStaff : queueCopy.footer.todayPacker, {
                n: packedTotal,
              })}
        </button>
      </div>
    </div>
  );
}
