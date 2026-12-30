/**
 * Offer Feed Types
 *
 * Canonical offer feed types consumed by `OfferManagerPort.listOffers` /
 * `listOfferEvents`. Platform-neutral; marketplace adapters map their native
 * offer-listing responses into this shape.
 *
 * @module libs/core/src/listings/domain/types
 */
import type { OfferPublicationStatus } from './offer-status-read.types';

/**
 * Offer feed input (pagination options).
 *
 * cursor is opaque and adapter-specific (e.g., offset for Allegro).
 */
export interface OfferFeedInput {
  cursor?: string | null;
  limit: number;
}

/**
 * Single offer feed item with deterministic linking keys.
 *
 * `null` says the offer has no such value. Leave `sku`, `ean` and `gtin` out when
 * the offer could not be read, so it is not shown as an offer without them.
 */
export interface OfferFeedItem {
  offerId: string;
  externalRef?: string | null;
  sku?: string | null;
  ean?: string | null;
  gtin?: string | null;
  /** The offer's title, shown to a person who links it by hand. */
  name?: string | null;
  publicationStatus?: OfferPublicationStatus | null;
  raw?: Record<string, unknown>;
}

/**
 * Offer feed output.
 */
export interface OfferFeedOutput {
  items: OfferFeedItem[];
  nextCursor: string | null;
}
