/**
 * Route: `/connections/new/dhl` - guided DHL Parcel Polska wizard.
 *
 * @module plugins/dhl
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getDhlMessages } from './messages';

export const dhlSetupRoute: RouteObject = {
  path: 'connections/new/dhl',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getDhlMessages().dhlSetupRoute.crumb;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { DhlSetupPage } = await import('./components/dhl-setup-page');
    return { Component: DhlSetupPage };
  },
};
