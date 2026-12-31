/**
 * Order detail tab list (#4286)
 *
 * The tab strip of the order detail page. Counts are shown only when the page
 * already holds the number; a missing count renders nothing, never a `0`
 * (absence is not "none").
 *
 * @module apps/web/src/features/orders/components
 */
import { useEffect, useRef, type ReactElement } from 'react';
import { TabsList, TabsTrigger } from '@openlinker/ui';
import type { OrderDetailTabId } from '../lib/order-detail-tabs';

export interface OrderDetailTabEntry {
  id: OrderDetailTabId;
  label: string;
  /** Omitted when unknown or zero. */
  count?: number;
  /** A problem lives in this tab: shows an attention dot. */
  flag?: boolean;
}

export function OrderDetailTabList({
  tabs,
  activeTab,
  ariaLabel,
  attentionLabel,
}: {
  tabs: readonly OrderDetailTabEntry[];
  activeTab: OrderDetailTabId;
  ariaLabel: string;
  attentionLabel: string;
}): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);
  // On a phone the strip is wider than the screen: a link to `?tab=history` must show History.
  // `scrollLeft` and not `scrollIntoView`, which would also move the page.
  useEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>(`#order-tab-${activeTab}`);
    if (list && tab) {
      list.scrollLeft += tab.getBoundingClientRect().left - list.getBoundingClientRect().left - (list.clientWidth - tab.offsetWidth) / 2;
    }
  }, [activeTab]);

  return (
    <TabsList ref={listRef} aria-label={ariaLabel} className="order-detail__tab-list">
      {tabs.map((tab) => (
        <TabsTrigger
          key={tab.id}
          value={tab.id}
          id={`order-tab-${tab.id}`}
          data-tour={tab.id !== 'shipping' ? undefined : 'order-tab-shipping'}
        >
          {tab.label}
          {tab.flag ? <span className="order-detail__tab-dot" role="img" aria-label={attentionLabel} /> : null}
          {tab.count !== undefined && tab.count > 0 ? (
            <span className="tabs__count">{tab.count}</span>
          ) : null}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
