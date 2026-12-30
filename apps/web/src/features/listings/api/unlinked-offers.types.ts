/**
 * Offers without a product (#4749) - mirrors `apps/api/src/listings/http/dto/unlinked-offers.dto.ts`.
 *
 * @module apps/web/src/features/listings/api
 */
import type { OfferPublicationStatus } from './listings.types';

export const UNLINKED_OFFER_REASONS = [
  'import_running',
  'no_match',
  'no_identifiers',
  'details_not_read',
  'catalogue_not_set',
  'ambiguous_sku',
  'ambiguous_barcode',
] as const;

export type UnlinkedOfferReason = (typeof UNLINKED_OFFER_REASONS)[number];

export interface UnlinkedOffer {
  id: string;
  connectionId: string;
  externalOfferId: string;
  name: string | null;
  sku: string | null;
  barcode: string | null;
  publicationStatus: OfferPublicationStatus | null;
  /** One of `UNLINKED_OFFER_REASONS`; a newer server can send one this build does not know. */
  reason: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface UnlinkedOffersFilters {
  connectionId?: string;
  reason?: UnlinkedOfferReason;
  search?: string;
  includeEnded?: boolean;
}

export interface PaginatedUnlinkedOffers {
  items: UnlinkedOffer[];
  total: number;
}

export interface LinkOfferInput {
  connectionId: string;
  externalOfferId: string;
  variantId: string;
}

export interface LinkOfferResponse {
  ordersEnqueued: number;
}
