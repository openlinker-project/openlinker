/**
 * Unlinked Offer Repository Port (#4749)
 *
 * One row per `(connectionId, externalOfferId)`. An offer can be linked in
 * several ways (a scan, auto-match, a match on an order), and only some of them
 * go through this store, so every read leaves out an offer that has a link.
 *
 * @module libs/core/src/listings/domain/ports
 */
import type { UnlinkedOffer } from '../entities/unlinked-offer.entity';
import type {
  PaginatedUnlinkedOffers,
  RecordUnlinkedOfferInput,
  UnlinkedOfferFilters,
  UnlinkedOfferReason,
} from '../types/unlinked-offer.types';

export interface UnlinkedOfferRepositoryPort {
  /** Insert or refresh the offers a scan just read. `firstSeenAt` does not move. */
  record(
    connectionId: string,
    offers: readonly RecordUnlinkedOfferInput[],
    seenAt: Date
  ): Promise<void>;

  remove(connectionId: string, externalOfferIds: readonly string[]): Promise<void>;

  /** Drop the offers a complete scan no longer found. Returns how many. */
  removeNotSeenSince(connectionId: string, before: Date): Promise<number>;

  updateReason(ids: readonly string[], reason: UnlinkedOfferReason): Promise<void>;

  /** Keyset page by id, for the second try. Ended offers are included. */
  findPage(connectionId: string, afterId: string | null, limit: number): Promise<UnlinkedOffer[]>;

  findOne(connectionId: string, externalOfferId: string): Promise<UnlinkedOffer | null>;

  findMany(
    filters: UnlinkedOfferFilters,
    pagination: { limit: number; offset: number }
  ): Promise<PaginatedUnlinkedOffers<UnlinkedOffer>>;

  countMany(filters: UnlinkedOfferFilters): Promise<number>;
}
