/**
 * Promotions list registry (#4565)
 *
 * What the Promotions list declares to the saved-views engine: the columns the
 * operator may move or hide, the filters a view carries and the built-in views
 * that replaced the status tabs. The position column (with its move arrows) and
 * the actions column are not here: they are fixed, so the page puts them around
 * the engine's columns.
 *
 * The status filter keeps the `tab` param the old tabs wrote, so a bookmarked
 * `?tab=paused` lands on the Paused view with no translation.
 *
 * No sorts: the order IS the order promotions are checked in, set by the
 * operator with the move arrows, so the engine keeps `sort` out of the address.
 *
 * @module apps/web/src/features/promotions/lib
 */
import type { ReactNode } from 'react';
import type { ListRegistry, SystemViewDef } from '../../saved-views';
import type { Promotion } from '../api/promotions.types';
import { PromotionAttentionValues, PromotionTabValues, type PromotionTab } from './promotion-view';

export const PROMOTIONS_PAGE_KEY = 'promotions';
export const ALL_PROMOTIONS_VIEW_ID = 'all';

export interface PromotionsListConfigInput {
  labels: {
    promotion: string;
    promotionFields: string;
    benefit: string;
    channels: string;
    state: string;
    usage: string;
  };
  /** Built-in view names: `all` plus one per status. */
  viewNames: Record<'all' | PromotionTab, string>;
  headers: { usage: ReactNode };
  cells: Record<'promotion' | 'benefit' | 'channels' | 'state' | 'usage', (row: Promotion) => ReactNode>;
}

const isOneOf =
  (values: readonly string[]) =>
  (raw: string): boolean =>
    values.includes(raw);

export function promotionsSystemViews(names: PromotionsListConfigInput['viewNames']): SystemViewDef[] {
  return [
    { id: ALL_PROMOTIONS_VIEW_ID, name: names.all, query: '' },
    ...PromotionTabValues.map((tab): SystemViewDef => ({ id: tab, name: names[tab], query: `tab=${tab}` })),
  ];
}

export function createPromotionsListRegistry(input: PromotionsListConfigInput): ListRegistry<Promotion> {
  const { labels, headers, cells } = input;
  return {
    pageKey: PROMOTIONS_PAGE_KEY,
    locked: {
      id: 'promotion',
      label: labels.promotion,
      description: labels.promotionFields,
      header: labels.promotion,
      render: cells.promotion,
      width: '20%',
      lines: 2,
    },
    columns: [
      { id: 'benefit', label: labels.benefit, defaultVisible: true, header: labels.benefit, render: cells.benefit, width: '16%', lines: 2 },
      { id: 'channels', label: labels.channels, defaultVisible: true, header: labels.channels, render: cells.channels, width: '14%', hideBelow: 1024 },
      { id: 'state', label: labels.state, defaultVisible: true, header: labels.state, render: cells.state, width: '11%', lines: 2 },
      { id: 'usage', label: labels.usage, defaultVisible: true, header: headers.usage, render: cells.usage, width: '15%', lines: 2, hideBelow: 768 },
    ],
    filters: [
      { key: 'tab', parse: isOneOf(PromotionTabValues) },
      { key: 'attention', parse: isOneOf(PromotionAttentionValues) },
      { key: 'channel' },
      { key: 'benefit', parse: isOneOf(['gift']) },
    ],
    sorts: [],
    defaultSort: { key: 'position', dir: 'asc' },
    systemViews: promotionsSystemViews(input.viewNames),
  };
}
