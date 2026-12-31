/**
 * Route: `/connections/new/inpost-vonhalsky` - guided InPost Von Halsky setup.
 *
 * @module plugins/inpost-vonhalsky
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getVonHalskyMessages } from './messages';

export const vonHalskySetupRoute: RouteObject = {
  path: 'connections/new/inpost-vonhalsky',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getVonHalskyMessages().setupPage.title;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { VonHalskySetupPage } = await import('./components/inpost-vonhalsky-setup-page');
    return { Component: VonHalskySetupPage };
  },
};
