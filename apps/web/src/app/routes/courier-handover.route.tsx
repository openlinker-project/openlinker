/**
 * Courier handover route (#831)
 *
 * `/shipments/handover` - "Przekaż kurierowi", reached from the shipments
 * list. Lazy-loaded page chunk.
 *
 * @module app/routes
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const courierHandoverRoute: RouteObject = {
  path: 'shipments/handover',
  handle: { crumb: { group: 'operations', page: 'courierHandover' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { CourierHandoverPage } = await import('../../pages/shipments/courier-handover-page');
    return { Component: CourierHandoverPage };
  },
};
