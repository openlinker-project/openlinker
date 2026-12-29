/**
 * Route: `/connections/new/baselinker` - guided Base (BaseLinker) wizard.
 *
 * @module plugins/baselinker
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getBaselinkerMessages } from './messages';

export const baselinkerSetupRoute: RouteObject = {
  path: 'connections/new/baselinker',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getBaselinkerMessages().setupRoute.crumb;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { BaselinkerSetupPage } = await import('./components/baselinker-setup-page');
    return { Component: BaselinkerSetupPage };
  },
};
