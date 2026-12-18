/**
 * Route: `/connections/new/furgonetka` - start the Furgonetka OAuth flow (#4501).
 *
 * @module plugins/furgonetka
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getFurgonetkaMessages } from './messages';

export const furgonetkaSetupRoute: RouteObject = {
  path: 'connections/new/furgonetka',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getFurgonetkaMessages().setupRoute.crumb;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { FurgonetkaSetupPage } = await import('./components/furgonetka-setup-page');
    return { Component: FurgonetkaSetupPage };
  },
};
