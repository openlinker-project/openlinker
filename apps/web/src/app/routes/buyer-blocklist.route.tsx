import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const buyerBlocklistRoute: RouteObject = {
  path: 'settings/buyer-blocklist',
  handle: { crumb: { group: 'platform', page: 'buyerBlocklist' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { BuyerBlocklistPage } = await import('../../pages/settings/buyer-blocklist-page');
    return { Component: BuyerBlocklistPage };
  },
};
