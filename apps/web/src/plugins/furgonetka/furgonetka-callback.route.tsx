/**
 * Route: `/integrations/furgonetka/connect/callback` - OAuth landing (#4501).
 *
 * The path is the API's `FURGONETKA_CALLBACK_PATH`: the redirect URI it sends
 * to Furgonetka defaults to the web app's origin plus this path.
 *
 * @module plugins/furgonetka
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../../app/nav-registry.types';
import { getFurgonetkaMessages } from './messages';

export const furgonetkaCallbackRoute: RouteObject = {
  path: 'integrations/furgonetka/connect/callback',
  // A getter so the crumb is read in the active language at render.
  handle: {
    crumb: {
      group: 'platform',
      get title(): string {
        return getFurgonetkaMessages().callbackRoute.crumb;
      },
    },
  } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { FurgonetkaCallbackPage } = await import('./components/furgonetka-callback-page');
    return { Component: FurgonetkaCallbackPage };
  },
};
