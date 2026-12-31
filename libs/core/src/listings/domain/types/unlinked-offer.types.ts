/**
 * Unlinked Offer Types (#4749)
 *
 * Why a marketplace offer has no product in OpenLinker, and the shapes the
 * store and its reads use.
 *
 * @module libs/core/src/listings/domain/types
 */
import type { OfferPublicationStatus } from './offer-status-read.types';

export const UnlinkedOfferReasonValues = [
  /**
   * The first import of a product catalogue is not finished, so the offer was not
   * compared: a second product with the same SKU may still arrive.
   */
  'import_running',
  /** The offer has a SKU or a barcode, and no product has it. */
  'no_match',
  /** The offer has neither a SKU nor a barcode. */
  'no_identifiers',
  /** The scan found the offer and could not read its SKU and barcode. */
  'details_not_read',
  /**
   * The offer has a barcode, but barcodes were not compared: the connection
   * names no product catalogue and there is not exactly one to choose.
   */
  'catalogue_not_set',
  /** More than one product has this SKU. */
  'ambiguous_sku',
  /** More than one product has this barcode. */
  'ambiguous_barcode',
] as const;

export type UnlinkedOfferReason = (typeof UnlinkedOfferReasonValues)[number];

export function isUnlinkedOfferReason(value: string): value is UnlinkedOfferReason {
  return (UnlinkedOfferReasonValues as readonly string[]).includes(value);
}

/** What a scan knows about an offer it could not link. */
export interface RecordUnlinkedOfferInput {
  externalOfferId: string;
  name: string | null;
  externalRef: string | null;
  sku: string | null;
  ean: string | null;
  gtin: string | null;
  /** Null when the channel did not report one. */
  publicationStatus: OfferPublicationStatus | null;
  reason: UnlinkedOfferReason;
}

export interface UnlinkedOfferProps extends RecordUnlinkedOfferInput {
  id: string;
  connectionId: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export interface UnlinkedOfferFilters {
  connectionId?: string;
  reason?: UnlinkedOfferReason;
  /** Matches the offer number, name, SKU or barcode. */
  search?: string;
  /** Ended offers cannot sell, so they are left out unless asked for. */
  includeEnded?: boolean;
}

export interface PaginatedUnlinkedOffers<T> {
  items: T[];
  total: number;
}
