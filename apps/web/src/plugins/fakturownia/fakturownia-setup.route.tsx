/**
 * Route: `/connections/new/fakturownia` - guided Fakturownia wizard.
 *
 * @module plugins/fakturownia
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getFakturowniaMessages } from './messages';

export const fakturowniaSetupRoute: RouteObject = {
  path: 'connections/new/fakturownia',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getFakturowniaMessages().setupPage.title;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { FakturowniaSetupPage } = await import('./components/fakturownia-setup-page');
    return { Component: FakturowniaSetupPage };
  },
};
