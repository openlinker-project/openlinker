import { redirect, type RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

const listingsListCrumb: RouteCrumbHandle = {
  crumb: { group: 'catalog', page: 'listings' },
};
const priceChangesCrumb: RouteCrumbHandle = {
  crumb: { group: 'catalog', page: 'priceChanges' },
};
const unlinkedOffersCrumb: RouteCrumbHandle = {
  crumb: { group: 'catalog', page: 'unlinkedOffers' },
};
const listingDetailCrumb: RouteCrumbHandle = {
  crumb: { group: 'catalog', page: 'listing' },
};
const bulkWizardCrumb: RouteCrumbHandle = {
  crumb: { group: 'catalog', page: 'bulkListing' },
};
const bulkBatchCrumb: RouteCrumbHandle = {
  crumb: { group: 'catalog', page: 'bulkBatch' },
};

export const listingsRoute: RouteObject = {
  path: 'listings',
  children: [
    {
      index: true,
      handle: listingsListCrumb,
      // The queue was a mode of this page until #3152; saved links still carry it.
      loader: ({ request }) => {
        const { searchParams } = new URL(request.url);
        if (searchParams.get('view') !== 'queue') return null;
        searchParams.delete('view');
        const rest = searchParams.toString();
        return redirect(`/listings/price-changes${rest ? `?${rest}` : ''}`);
      },
      lazy: async () => {
        const { ListingsListPage } = await import('../../pages/listings/listings-list-page');
        return { Component: ListingsListPage };
      },
    },
    {
      // #740 — bulk listing wizard. Path is split so the dynamic `:id` route
      // below doesn't intercept the literal `bulk-create` segment.
      path: 'bulk-create/wizard',
      handle: bulkWizardCrumb,
      lazy: async () => {
        const { BulkCreateWizardPage } = await import(
          '../../pages/listings/bulk-create-wizard-page'
        );
        return { Component: BulkCreateWizardPage };
      },
    },
    {
      // #741 — bulk batch progress page.
      path: 'bulk-batches/:batchId',
      handle: bulkBatchCrumb,
      lazy: async () => {
        const { BulkBatchProgressPage } = await import(
          '../../pages/listings/bulk-batch-progress-page'
        );
        return { Component: BulkBatchProgressPage };
      },
    },
    {
      path: 'price-changes',
      handle: priceChangesCrumb,
      lazy: async () => {
        const { PriceChangesPage } = await import('../../pages/listings/price-changes-page');
        return { Component: PriceChangesPage };
      },
    },
    {
      path: 'unlinked',
      handle: unlinkedOffersCrumb,
      lazy: async () => {
        const { UnlinkedOffersPage } = await import('../../pages/listings/unlinked-offers-page');
        return { Component: UnlinkedOffersPage };
      },
    },
    {
      path: ':id',
      handle: listingDetailCrumb,
      lazy: async () => {
        const { ListingDetailPage } = await import('../../pages/listings/listing-detail-page');
        return { Component: ListingDetailPage };
      },
    },
  ],
};
