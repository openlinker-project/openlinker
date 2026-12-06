/**
 * Sales documents per channel - routes (#4437)
 *
 * The per-channel screens beside the market page at `settings/sales-documents`. Paths come from
 * the feature's one spelling of them. The batch screen reuses the existing batch page until its
 * redesign lands.
 */
import type { RouteObject } from 'react-router-dom';
import { SALES_DOCUMENTS_ROUTE_PATHS } from '../../features/sales-documents';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const salesDocumentsChannelRoute: RouteObject = {
  path: SALES_DOCUMENTS_ROUTE_PATHS.channel,
  handle: { crumb: { group: 'settings', page: 'salesDocumentsChannel' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { SalesDocumentsChannelPage } = await import('../../pages/settings/sales-documents-channel-page');
    return { Component: SalesDocumentsChannelPage };
  },
};

export const salesDocumentsCountriesRoute: RouteObject = {
  path: SALES_DOCUMENTS_ROUTE_PATHS.countries,
  handle: { crumb: { group: 'settings', page: 'salesDocumentsCountries' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { SalesDocumentsCountriesPage } = await import('../../pages/settings/sales-documents-countries-page');
    return { Component: SalesDocumentsCountriesPage };
  },
};

export const salesDocumentsCheckRoute: RouteObject = {
  path: SALES_DOCUMENTS_ROUTE_PATHS.check,
  handle: { crumb: { group: 'settings', page: 'salesDocumentsCheck' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { SalesDocumentsCheckPage } = await import('../../pages/settings/sales-documents-check-page');
    return { Component: SalesDocumentsCheckPage };
  },
};

export const salesDocumentsConnectionsRoute: RouteObject = {
  path: SALES_DOCUMENTS_ROUTE_PATHS.connections,
  handle: { crumb: { group: 'settings', page: 'salesDocumentsConnections' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { SalesDocumentsConnectionsPage } = await import(
      '../../pages/settings/sales-documents-connections-page'
    );
    return { Component: SalesDocumentsConnectionsPage };
  },
};

export const salesDocumentsConnectionBatchesRoute: RouteObject = {
  path: SALES_DOCUMENTS_ROUTE_PATHS.connectionBatches,
  handle: { crumb: { group: 'settings', page: 'salesDocumentBatch' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { SalesDocumentBatchPage } = await import('../../pages/settings/sales-document-batch-page');
    return { Component: SalesDocumentBatchPage };
  },
};

export const salesDocumentsGiftsRoute: RouteObject = {
  path: SALES_DOCUMENTS_ROUTE_PATHS.gifts,
  handle: { crumb: { group: 'settings', page: 'salesDocumentsGifts' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { SalesDocumentsGiftsPage } = await import('../../pages/settings/sales-documents-gifts-page');
    return { Component: SalesDocumentsGiftsPage };
  },
};

export const salesDocumentsChannelRoutes: RouteObject[] = [
  salesDocumentsChannelRoute,
  salesDocumentsCountriesRoute,
  salesDocumentsCheckRoute,
  salesDocumentsConnectionsRoute,
  salesDocumentsConnectionBatchesRoute,
  salesDocumentsGiftsRoute,
];
