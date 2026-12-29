import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const connectionsRoute: RouteObject = {
  path: 'connections',
  handle: { crumb: { group: 'administration', page: 'connections' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { ConnectionsPage } = await import('../../pages/connections/connections-page');
    return { Component: ConnectionsPage };
  },
};
