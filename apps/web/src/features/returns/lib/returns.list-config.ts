/**
 * Returns list registry (#4624 E7)
 *
 * The returns list on the shared list engine, like every other list: the
 * built-in views are the four states a return can be in (to do, in dispute,
 * on the way, closed), the Columns panel offers the facts a row can show, and
 * the sorts order the page on screen (`GET /returns` takes no sort).
 *
 * Filter keys are the API's own (`tab`, `salesSpaceId`, `sourceConnectionId`), so a saved view
 * passes the server's check against `ListReturnsQueryDto`.
 *
 * @module apps/web/src/features/returns/lib
 */
import type { ReactNode } from 'react';
import type { ListRegistry, SystemViewDef } from '../../saved-views';
import { withColumnLayout } from '../../saved-views';
import { RETURN_LIST_TAB_VALUES, type ReturnListItem, type ReturnListTab } from '../api/returns.types';

/** The view a list opens on: what needs doing. Its query is empty because `todo` is the API default. */
export const DEFAULT_RETURNS_VIEW_ID: ReturnListTab = 'todo';

export const isReturnListTab = (raw: string): raw is ReturnListTab =>
  (RETURN_LIST_TAB_VALUES as readonly string[]).includes(raw);

export type ReturnsColumnId = 'next' | 'amount' | 'due' | 'channel' | 'kind' | 'opened';

export interface ReturnsListConfigInput {
  labels: Record<'return' | 'returnFields' | ReturnsColumnId, string>;
  sorts: Record<'openedDesc' | 'openedAsc' | 'amountDesc' | 'dueAsc', string>;
  viewNames: Record<ReturnListTab, string>;
  cells: Record<'return' | ReturnsColumnId, (row: ReturnListItem) => ReactNode>;
}

export function returnsSystemViews(names: Record<ReturnListTab, string>): SystemViewDef[] {
  return RETURN_LIST_TAB_VALUES.map((tab) => ({
    id: tab,
    name: names[tab],
    query: tab === DEFAULT_RETURNS_VIEW_ID ? '' : `tab=${tab}`,
    tone: tab === 'dispute' ? ('warning' as const) : undefined,
  }));
}

export function createReturnsListRegistry(input: ReturnsListConfigInput): ListRegistry<ReturnListItem> {
  const { labels, cells } = input;
  return {
    pageKey: 'returns',
    locked: {
      id: 'return',
      label: labels.return,
      description: labels.returnFields,
      header: labels.return,
      render: cells.return,
      lines: 2,
    },
    columns: withColumnLayout(
      [
        { id: 'next', label: labels.next, defaultVisible: true, width: '14rem', header: labels.next, render: cells.next },
        { id: 'channel', label: labels.channel, defaultVisible: false, width: '9rem', header: labels.channel, render: cells.channel, hideBelow: 1024 },
        { id: 'kind', label: labels.kind, defaultVisible: false, width: '7rem', header: labels.kind, render: cells.kind, hideBelow: 1024 },
        { id: 'opened', label: labels.opened, defaultVisible: false, width: '7rem', header: labels.opened, render: cells.opened, sortKey: 'opened', hideBelow: 768 },
        { id: 'amount', label: labels.amount, defaultVisible: true, width: '8rem', header: labels.amount, render: cells.amount, align: 'right', sortKey: 'amount', hideBelow: 480 },
        { id: 'due', label: labels.due, defaultVisible: true, width: '8.5rem', header: labels.due, render: cells.due, align: 'right', sortKey: 'due', lines: 2 },
      ],
      {},
    ),
    filters: [{ key: 'tab', parse: isReturnListTab }, { key: 'salesSpaceId' }, { key: 'sourceConnectionId' }],
    sorts: [
      { key: 'opened', dir: 'desc', label: input.sorts.openedDesc },
      { key: 'opened', dir: 'asc', label: input.sorts.openedAsc },
      { key: 'amount', dir: 'desc', label: input.sorts.amountDesc },
      { key: 'due', dir: 'asc', label: input.sorts.dueAsc },
    ],
    defaultSort: { key: 'opened', dir: 'desc' },
    systemViews: returnsSystemViews(input.viewNames),
  };
}
