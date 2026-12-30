/**
 * Queue
 *
 * The line of wizards: done, open, waiting. A long line is told per platform.
 *
 * @module features/sales-spaces/components
 */
import { useEffect, useRef, type ReactElement } from 'react';
import { interpolate } from '../../../shared/i18n';
import type { SetupPlanItem } from '../api/sales-spaces.types';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import { itemName } from '../lib/sales-space-view';
import { cx, PlatformMark, Tick } from './bits';
import { useSalesSpacesPage } from './sales-spaces-page-context';

const LONG_LINE = 6;

export function Queue({ current }: { current: SetupPlanItem }): ReactElement {
  const page = useSalesSpacesPage();
  const { copy, platformName } = useSalesSpaceCopy();
  const { items } = page.salesSpace.plan;
  const line = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const now = line.current?.querySelector<HTMLElement>('.is-now');
    if (line.current && now)
      line.current.scrollLeft = now.offsetLeft - line.current.offsetLeft - 12;
  }, [current.id]);

  const groups =
    items.length > LONG_LINE
      ? [...new Set(items.map((item) => item.platformType))].map((type) =>
          items.filter((item) => item.platformType === type)
        )
      : items.map((item) => [item]);
  const isDone = (item: SetupPlanItem): boolean => item.connectionId !== undefined;
  return (
    <ol className="q-line" aria-label={copy.queue.label} ref={line}>
      {groups.map((group) => {
        const now = group.find((item) => item.id === current.id);
        const next = group.find((item) => !isDone(item));
        const item = now ?? next ?? group[0];
        const done = next === undefined;
        const account = page.list.find((a) => a.id === item.connectionId);
        const position = now ? group.indexOf(now) + 1 : group.filter(isDone).length;
        return (
          <li key={group[0].id} className={cx(done && 'is-done', now && 'is-now')}>
            <button
              type="button"
              aria-current={now ? 'step' : undefined}
              disabled={done || now !== undefined}
              onClick={() => page.connect(item)}
            >
              {done ? <Tick /> : <PlatformMark platformType={item.platformType} />}
              <b>
                {group.length === 1
                  ? account?.name ?? itemName(page.salesSpace, item, page.platforms)
                  : platformName(item.platformType)}
              </b>
              {group.length > 1 && (
                <span>{interpolate(copy.queue.of, { i: position, n: group.length })}</span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
