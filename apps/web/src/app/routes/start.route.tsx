import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

/**
 * Post-login landing page (#4553). The Start page owns `/`; the analytics
 * report it replaced lives at `/analytics` (see `analytics.route.tsx`).
 */
export const startIndexRoute: RouteObject = {
  index: true,
  handle: { crumb: { group: 'operations', page: 'start' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { StartPage } = await import('../../pages/start/start-page');
    return { Component: StartPage };
  },
};
