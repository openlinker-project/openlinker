/**
 * Route: `/connections/new/wfirma` - guided wFirma wizard.
 *
 * @module plugins/wfirma
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getWfirmaMessages } from './messages';

export const wfirmaSetupRoute: RouteObject = {
  path: 'connections/new/wfirma',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getWfirmaMessages().setupPage.title;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { WfirmaSetupPage } = await import('./components/wfirma-setup-page');
    return { Component: WfirmaSetupPage };
  },
};
