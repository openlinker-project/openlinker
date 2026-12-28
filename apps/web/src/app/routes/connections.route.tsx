import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const connectionsRoute: RouteObject = {
  path: 'connections',
  handle: { crumb: { group: 'administration', page: 'connections' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { FirmsPage } = await import('../../features/firms');
    return { Component: FirmsPage };
  },
};
