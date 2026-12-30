/**
 * The collapsed queue column (#4344, #4346)
 *
 * Folded, the queue still answers "what is next and how urgent": the count of
 * parcels to pack, how many are overdue, then the next six as photos with their
 * ship-by time. The order is stable and never depends on which parcel is open
 * (mine first, then deadline), so opening one marks it in place instead of
 * reshuffling the rail under the packer's eye; an open parcel outside the six is
 * pinned on top.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import type { BenchWork } from '../api/bench-work.types';
import { useBenchOpenBox } from '../hooks/bench-open-box-context';
import { useBenchSalesSpace } from '../hooks/bench-sales-space-context';
import { useBenchWorkQuery } from '../hooks/use-bench-work-query';
import { describeQueueDeadline } from '../lib/bench-queue-deadline';
import { groupBenchWork, inBenchSalesSpace } from '../lib/bench-work-presentation';
import { BenchIcon } from './bench-icons';
import { BenchThumb } from './bench-thumb';
import { formatQueueRelative } from './bench-queue-row';

const SHOWN = 6;

export interface BenchQueueRailProps {
  readonly onExpand: () => void;
  readonly activeWorkId?: string | null;
  readonly onOpenParcel?: (workId: string) => void;
  readonly now?: Date;
}

/** Mine first, then nearest deadline (no deadline last), then reference. */
function stableOrder(a: BenchWork, b: BenchWork): number {
  const mine = Number(a.assignmentState !== 'mine') - Number(b.assignmentState !== 'mine');
  if (mine !== 0) return mine;
  const ad = a.dispatchByAt === null ? Number.POSITIVE_INFINITY : Date.parse(a.dispatchByAt);
  const bd = b.dispatchByAt === null ? Number.POSITIVE_INFINITY : Date.parse(b.dispatchByAt);
  if (ad !== bd) return ad < bd ? -1 : 1;
  return a.orderReference.localeCompare(b.orderReference);
}

export function BenchQueueRail({
  onExpand,
  activeWorkId = null,
  onOpenParcel,
  now = new Date(),
}: BenchQueueRailProps): ReactElement {
  const copy = useMessages('bench').queue;
  const query = useBenchWorkQuery();
  const openBox = useBenchOpenBox();
  const { salesSpaceId } = useBenchSalesSpace();
  const works = inBenchSalesSpace(query.data?.works ?? [], salesSpaceId);
  // Yours and the free ones: another packer's parcel is not work for this person.
  const all = groupBenchWork(works).toPack.filter((work) => work.assignmentState !== 'assigned-other');
  const stable = [...all].sort(stableOrder);
  const next = stable.slice(0, SHOWN);
  const open = all.find((work) => work.workId === activeWorkId);
  const pinned = open !== undefined && !next.includes(open) ? open : null;
  const late = all.filter((work) => describeQueueDeadline(work.dispatchByAt, now).tone === 'late').length;

  return (
    <div className="bench-rail-col" data-testid="bench-queue-rail">
      <button
        type="button"
        className="bench-rail-col__open"
        onClick={onExpand}
        aria-label={copy.person.railShow}
        title={copy.person.railShow}
      >
        <BenchIcon.Chevron size={16} />
      </button>
      <span className="bench-rail-col__n" title={copy.person.railTitle}>
        <b>{all.length}</b>
        <small>{copy.person.railCount}</small>
      </span>
      {late > 0 ? (
        <span
          className="bench-rail-col__late"
          title={interpolate(copy.person.railLate, { n: late })}
          data-testid="bench-rail-late"
        >
          <BenchIcon.Alert size={11} />
          {late}
        </span>
      ) : null}
      <span className="bench-rail-col__sep" aria-hidden="true" />
      <ul className="bench-rail-col__list">
        {[...(pinned === null ? [] : [pinned]), ...next].map((work, index) => {
          const due = describeQueueDeadline(work.dispatchByAt, now);
          const isOpen = work.workId === activeWorkId;
          const first = work.items[0];
          const more = Math.max(0, work.lineCount - 1);
          const rel = formatQueueRelative(due.relative, copy.deadline);
          return (
            <li key={work.workId} className={pinned !== null && index === 0 ? 'bench-rail-col__pinned' : undefined}>
              <button
                type="button"
                className={`bench-rail-col__it is-open-${String(isOpen)} is-${due.tone}${isOpen ? ' is-open' : ''}`}
                onClick={() => {
                  onOpenParcel?.(work.workId);
                }}
                title={`${work.orderReference} · ${work.buyerName ?? ''}\n${first?.name ?? ''}\n${due.at === '' ? '' : `${due.at} · `}${rel}`}
                aria-label={interpolate(copy.person.railOpen, {
                  reference: work.orderReference,
                  buyer: work.buyerName ?? '',
                  rel,
                })}
              >
                <BenchThumb
                  className="bench-qr__plinth"
                  imageUrl={first?.imageUrl ?? null}
                  name={first?.name ?? null}
                />
                {more > 0 ? <i className="bench-rail-col__more">+{more}</i> : null}
                <small>
                  {isOpen && openBox !== null ? `${openBox.verified}/${openBox.total}` : due.at || '-'}
                </small>
              </button>
            </li>
          );
        })}
      </ul>
      {all.length > next.length ? (
        <button type="button" className="bench-rail-col__rest" onClick={onExpand}>
          {interpolate(copy.person.railRest, { n: all.length - next.length })}
        </button>
      ) : null}
      <span className="bench-sp" />
      <kbd className="bench-kbd">L</kbd>
    </div>
  );
}
