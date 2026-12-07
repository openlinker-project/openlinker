/**
 * useSalesDocumentsGuide (#4437)
 *
 * The help guide of the per-channel screens, in the shape `PageGuide` takes. The entry ids are what
 * a screen's `HelpHint` opens: `g-table`, `g-and`, `g-order`, `g-from`.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { useMemo } from 'react';
import type { GuideSection } from '../../../shared/ui/guide-drawer';
import { useMessages } from '../../../shared/i18n';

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
      defaultOpen: ['g-order-s'],
      sections: [
        {
          id: 'g-order-s',
          number: '01',
          title: g.order.title,
          summary: g.order.summary,
          items: [
            { id: 'g-order', name: g.order.rules, body: g.order.rulesBody },
            { id: 'g-default', name: g.order.default, body: g.order.defaultBody },
            { id: 'g-world', name: g.order.world, body: g.order.worldBody },
            { id: 'g-held', name: g.order.held, body: g.order.heldBody },
          ],
        },
        {
          id: 'g-rules-s',
          number: '02',
          title: g.rules.title,
          summary: g.rules.summary,
          items: [
            { id: 'g-and', name: g.rules.and, body: g.rules.andBody },
            { id: 'g-unknown', name: g.rules.unknown, body: g.rules.unknownBody },
            { id: 'g-overlap', name: g.rules.overlap, body: g.rules.overlapBody },
            { id: 'g-draft', name: g.rules.draft, body: g.rules.draftBody },
            { id: 'g-from', name: g.rules.from, body: g.rules.fromBody },
          ],
        },
        {
          id: 'g-table-s',
          number: '03',
          title: g.table.title,
          summary: g.table.summary,
          items: [
            { id: 'g-table', name: g.table.row, body: g.table.rowBody },
            { id: 'g-lines', name: g.table.lines, body: g.table.linesBody },
            { id: 'g-source', name: g.table.source, body: g.table.sourceBody },
            { id: 'g-clash', name: g.table.clash, body: g.table.clashBody },
          ],
        },
        {
          id: 'g-when-s',
          number: '04',
          title: g.when.title,
          summary: g.when.summary,
          items: [
            { id: 'g-paid', name: g.when.paid, body: g.when.paidBody },
            { id: 'g-shipped', name: g.when.shipped, body: g.when.shippedBody },
            { id: 'g-manual', name: g.when.manual, body: g.when.manualBody },
            { id: 'g-conn', name: g.when.conn, body: g.when.connBody },
          ],
        },
      ],
    }),
    [g]
  );
}
