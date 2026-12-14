import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

/**
 * The sales analytics report. It owned `/` from #2740 until the Start page
 * took the index (#4553); `/analytics` renders it again instead of redirecting.
 */
export const analyticsRoute: RouteObject = {
  path: 'analytics',
  handle: { crumb: { group: 'operations', page: 'analytics' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { AnalyticsPage } = await import('../../pages/analytics/analytics-page');
    return { Component: AnalyticsPage };
  },
};
