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
}

export interface OfferMappingSyncResult {
  scanned: number;
  linked: number;
  skipped: number;
  /**
   * The offers of this page that have a link to a variant, new or old. An offer
   * that stays linked to another variant than this scan would choose is one too.
   */
  linkedOfferIds: string[];
  nextCursor: string | null;
}

export interface IOfferMappingSyncService {
  sync(connectionId: string, options: OfferMappingSyncOptions): Promise<OfferMappingSyncResult>;
}
