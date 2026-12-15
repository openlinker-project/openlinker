import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const helpRoute: RouteObject = {
  path: 'help',
  handle: { crumb: { group: 'administration', page: 'help' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { HelpPage } = await import('../../pages/help/help-page');
    return { Component: HelpPage };
  },
};
