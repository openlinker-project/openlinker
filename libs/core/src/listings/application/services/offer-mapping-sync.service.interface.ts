/**
 * Offer Mapping Sync Service Interface
 *
 * @module libs/core/src/listings/application/services
 */

export interface OfferMappingSyncOptions {
  limit: number;
  cursor?: string | null;
  feedType?: 'offers' | 'events';
  masterConnectionId?: string | null;
  /**
   * When the full scan this page belongs to began. The last page then drops the
   * stored offers that the scan did not find. Absent: nothing is dropped.
   */
  scanStartedAt?: Date;
}

export interface OfferMappingSyncResult {
  scanned: number;
  linked: number;
  skipped: number;
  nextCursor: string | null;
}

export interface OfferRelinkResult {
  checked: number;
  /** Offers that got a product in this run. */
  linkedOfferIds: string[];
}

export interface IOfferMappingSyncService {
  sync(connectionId: string, options: OfferMappingSyncOptions): Promise<OfferMappingSyncResult>;

  /**
   * Apply the link rules again to the stored offers without a product (#4749),
   * against the catalogue as it is now. Never calls the marketplace.
   */
  relink(connectionId: string): Promise<OfferRelinkResult>;
}
