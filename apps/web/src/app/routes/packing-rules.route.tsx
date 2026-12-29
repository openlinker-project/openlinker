/**
 * Route: `/settings/packing/rules` - the company's packing rules (#4387)
 *
 * Beside, not instead of, `/settings/packing`, which stays the OMS setup
 * wizard and its status page. Lazy: nothing else in the entry bundle needs
 * `features/packing-rules`.
 *
 * @module app/routes
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const packingRulesRoute: RouteObject = {
  path: 'settings/packing/rules',
  handle: { crumb: { group: 'settings', page: 'packingRules' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { PackingRulesPage } = await import('../../pages/oms/packing-rules-page');
    return { Component: PackingRulesPage };
  },
};
