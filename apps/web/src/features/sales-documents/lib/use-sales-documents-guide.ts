/**
 * useSalesDocumentsGuide (#4437)
 *
 * The help guide of the per-channel screens, in the shape `PageGuide` takes. The entry ids are what
 * a screen's `HelpHint` opens: `g-table`, `g-and`, `g-order` (the whole order-of-decisions
 * section), `g-from`. Sections and entries run in the mockup's order.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { useMemo } from 'react';
import type { GuideSection } from '../../../shared/ui/guide-drawer';
import { useMessages } from '../../../shared/i18n';

/**
 * Entry and section ids of the guide; pass one to `<HelpHint guide={...} />`. `orderSection` is the
 * whole order of decisions; `order` is its first step, the delivery country's rules.
 */
export const SALES_DOCUMENTS_GUIDE_ANCHORS = {
  orderSection: 'g-order',
  order: 'g-rules',
  default: 'g-default',
  world: 'g-world',
  held: 'g-held',
  rulesSection: 'g-rules-s',
  and: 'g-and',
  unknown: 'g-unknown',
  overlap: 'g-overlap',
  draft: 'g-draft',
  from: 'g-from',
  tableSection: 'g-table-s',
  table: 'g-table',
  lines: 'g-lines',
  source: 'g-source',
  clash: 'g-clash',
  whenSection: 'g-when',
  paid: 'g-paid',
  shipped: 'g-shipped',
  manual: 'g-manual',
  conn: 'g-conn',
} as const;
export type SalesDocumentsGuideAnchor = (typeof SALES_DOCUMENTS_GUIDE_ANCHORS)[keyof typeof SALES_DOCUMENTS_GUIDE_ANCHORS];

const A = SALES_DOCUMENTS_GUIDE_ANCHORS;

export interface SalesDocumentsGuide {
  title: string;
  lede: string;
  sections: GuideSection[];
  defaultOpen: string[];
}

export function useSalesDocumentsGuide(): SalesDocumentsGuide {
  const g = useMessages('sales-documents').perChannel.guide;
  return useMemo(
    () => ({
      title: g.title,
      lede: g.lede,
      defaultOpen: [A.orderSection],
      sections: [
        {
          id: A.orderSection,
          number: '01',
          title: g.order.title,
          summary: g.order.summary,
          items: [
            { id: A.order, name: g.order.rules, body: g.order.rulesBody },
            { id: A.default, name: g.order.default, body: g.order.defaultBody },
            { id: A.world, name: g.order.world, body: g.order.worldBody },
            { id: A.held, name: g.order.held, body: g.order.heldBody },
          ],
        },
        {
          id: A.rulesSection,
          number: '02',
          title: g.rules.title,
          summary: g.rules.summary,
          items: [
            { id: A.and, name: g.rules.and, body: g.rules.andBody },
            { id: A.unknown, name: g.rules.unknown, body: g.rules.unknownBody },
            { id: A.overlap, name: g.rules.overlap, body: g.rules.overlapBody },
            { id: A.draft, name: g.rules.draft, body: g.rules.draftBody },
            { id: A.from, name: g.rules.from, body: g.rules.fromBody },
          ],
        },
        {
          id: A.whenSection,
          number: '03',
          title: g.when.title,
          summary: g.when.summary,
          items: [
            { id: A.paid, name: g.when.paid, body: g.when.paidBody },
            { id: A.shipped, name: g.when.shipped, body: g.when.shippedBody },
            { id: A.manual, name: g.when.manual, body: g.when.manualBody },
            { id: A.conn, name: g.when.conn, body: g.when.connBody },
          ],
        },
        {
          id: A.tableSection,
          number: '04',
          title: g.table.title,
          summary: g.table.summary,
          items: [
            { id: A.table, name: g.table.row, body: g.table.rowBody },
            { id: A.lines, name: g.table.lines, body: g.table.linesBody },
            { id: A.clash, name: g.table.clash, body: g.table.clashBody },
            { id: A.source, name: g.table.source, body: g.table.sourceBody },
          ],
        },
      ],
    }),
    [g]
  );
}
