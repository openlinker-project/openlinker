/**
 * The bell entry for price changes waiting for a decision (#3152)
 *
 * One entry, always about the present: its text follows the count and it goes
 * away when nothing waits. Keyed by the newest change, so archiving it hides
 * this batch and only a newer change brings an entry back.
 *
 * Mounted once, inside the release center provider that binds the store to the
 * signed-in user.
 *
 * @module apps/web/src/features/price-changes/hooks
 */
import { useEffect } from 'react';
import { usePermission } from '../../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { replaceNotification, useNotificationMessages } from '../../release-center';
import { rowStateFor } from '../lib/group-price-changes';
import { usePriceChangeCountsQuery } from './use-price-change-counts-query';
import { usePriceChangesQuery } from './use-price-changes-query';

const TOPIC = 'price-changes';
const REFRESH_MS = 5 * 60_000;

export function usePriceChangesBellEntry(): void {
  // Only someone who can decide is asked to.
  const canDecide = usePermission('listings:write');
  const copy = useMessages('price-changes').bellEntry;
  const format = useFormat();
  const counts = usePriceChangeCountsQuery({ enabled: canDecide }).data;
  const list = usePriceChangesQuery(undefined, { enabled: canDecide, refetchIntervalMs: REFRESH_MS }).data;
  // Rebinding the store to a user empties it, so the entry is published again then.
  const messages = useNotificationMessages();

  useEffect(() => {
    if (!counts || !list) return;
    const undecided = list.items.filter((item) => !item.resolvedAt && !item.publishing);
    if (counts.total === 0 || undecided.length === 0) {
      replaceNotification(TOPIC, null);
      return;
    }
    const newest = undecided.reduce((a, b) => (a.detectedAt > b.detectedAt ? a : b));
    const largest = undecided
      .filter((item) => rowStateFor(item) === 'row-pending' && item.computedOldAmount !== null)
      .sort((a, b) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0))[0];
    const money = (amount: number): string =>
      format.money(amount, largest?.destinationCurrency ?? undefined);
    replaceNotification(TOPIC, {
      dedupeKey: `${TOPIC}:${newest.detectedAt}`,
      createdAt: newest.detectedAt,
      severity: 'warning',
      silent: true,
      title: interpolate(copy.title, { n: format.number(counts.total) }),
      body:
        largest && largest.computedOldAmount !== null
          ? interpolate(copy.largest, {
              channel: largest.destinationLabel,
              from: money(largest.computedOldAmount),
              to: money(largest.computedNewAmount),
            })
          : undefined,
      action: { label: copy.open, to: '/listings/price-changes' },
    });
  }, [counts, list, messages, copy, format]);
}

/** Render-nothing host, so the shell does not re-render with every queue read. */
export function PriceChangesBellEntry(): null {
  usePriceChangesBellEntry();
  return null;
}
