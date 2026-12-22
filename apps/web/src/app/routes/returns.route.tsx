/**
 * Returns route (#2335, detail added by #2336)
 *
 * `/returns` (the list) and `/returns/:returnId` (the detail). Both are lazy
 * page chunks and both carry their own breadcrumb — the crumb-contract test
 * asserts every lazy leaf does, and a parent that only groups children has no
 * semantic title of its own.
 *
 * The list became an INDEX child here so the detail can sit beside it. That is
 * also what makes the list's `rowHref={(item) => item.id}` resolve against
 * `/returns` (the `invoices` / `customers` shape); #2335 deliberately held the
 * prop back until this route existed, because a row that navigates to an
 * unregistered path clicks through to a blank page.
 *
 * @module app/routes
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

const returnsListCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'returns' },
};

const returnsReceiveCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'returnsReceive' },
};

const returnsReportCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'returnsReport' },
};

const returnDetailCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'return' },
};

export const returnsRoute: RouteObject = {
  path: 'returns',
  children: [
    {
      index: true,
      handle: returnsListCrumb,
      lazy: async () => {
        const { ReturnsListPage } = await import('../../pages/returns/returns-list-page');
        return { Component: ReturnsListPage };
      },
    },
    // #4624 E3. Declared before `:returnId`, which would otherwise match it.
    {
      path: 'receive',
      handle: returnsReceiveCrumb,
      lazy: async () => {
        const { ReturnReceivePage } = await import('../../pages/returns/return-receive-page');
        return { Component: ReturnReceivePage };
      },
    },
    // #4624 E7. Also before `:returnId`.
    {
      path: 'report',
      handle: returnsReportCrumb,
      lazy: async () => {
        const { ReturnsReportPage } = await import('../../pages/returns/returns-report-page');
        return { Component: ReturnsReportPage };
      },
    },
    {
      path: ':returnId',
      handle: returnDetailCrumb,
      lazy: async () => {
        const { ReturnDetailPage } = await import('../../pages/returns/return-detail-page');
        return { Component: ReturnDetailPage };
      },
    },
  ],
};
