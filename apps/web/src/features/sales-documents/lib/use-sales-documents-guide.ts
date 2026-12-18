/**
 * useSalesDocumentsGuide (#4437)
 *
 * The help guide of the per-channel screens, in the shape `PageGuide` takes. The entry ids are what
 * a screen's `HelpHint` opens: `g-table`, `g-and`, `g-order` (the whole order-of-decisions
 * section), `g-from`, `g-unknown`. Sections and entries run in the mockup's order, written for the
 * round-11 last-row model: every country's rules end with "the rest of the orders".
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
  hold: 'g-hold',
  heldSection: 'g-held-s',
  held: 'g-held',
  noSetting: 'g-nosetting',
  waiting: 'g-waiting',
  rulesSection: 'g-rules-s',
  and: 'g-and',
  unknown: 'g-unknown',
  overlap: 'g-overlap',
  draft: 'g-draft',
  from: 'g-from',
  template: 'g-template',
  whenSection: 'g-when',
  paid: 'g-paid',
  manual: 'g-manual',
  batch: 'g-batch',
  conn: 'g-conn',
  tableSection: 'g-table-s',
  table: 'g-table',
  lines: 'g-lines',
  noChannel: 'g-nochannel',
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
            { id: A.hold, name: g.order.hold, body: g.order.holdBody },
          ],
        },
        {
          id: A.heldSection,
          number: '02',
          title: g.held.title,
          summary: g.held.summary,
          items: [
            { id: A.held, name: g.held.twoRules, body: g.held.twoRulesBody },
            { id: A.noSetting, name: g.held.noSetting, body: g.held.noSettingBody },
            { id: A.waiting, name: g.held.waiting, body: g.held.waitingBody },
          ],
        },
        {
          id: A.rulesSection,
          number: '03',
          title: g.rules.title,
          summary: g.rules.summary,
          items: [
            { id: A.and, name: g.rules.and, body: g.rules.andBody },
            { id: A.unknown, name: g.rules.unknown, body: g.rules.unknownBody },
            { id: A.overlap, name: g.rules.overlap, body: g.rules.overlapBody },
            { id: A.draft, name: g.rules.draft, body: g.rules.draftBody },
            { id: A.from, name: g.rules.from, body: g.rules.fromBody },
            { id: A.template, name: g.rules.template, body: g.rules.templateBody },
          ],
        },
        {
          id: A.whenSection,
          number: '04',
          title: g.when.title,
          summary: g.when.summary,
          items: [
            { id: A.paid, name: g.when.paid, body: g.when.paidBody },
            { id: A.manual, name: g.when.manual, body: g.when.manualBody },
            { id: A.batch, name: g.when.batch, body: g.when.batchBody },
            { id: A.conn, name: g.when.conn, body: g.when.connBody },
          ],
        },
        {
          id: A.tableSection,
          number: '05',
          title: g.table.title,
          summary: g.table.summary,
          items: [
            { id: A.table, name: g.table.view, body: g.table.viewBody },
            { id: A.lines, name: g.table.lines, body: g.table.linesBody },
            { id: A.noChannel, name: g.table.noChannel, body: g.table.noChannelBody },
          ],
        },
      ],
    }),
    [g]
  );
}
