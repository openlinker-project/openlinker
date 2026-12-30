/**
 * Unlinked Offers Service Interface (#4749)
 *
 * @module libs/core/src/listings/application/interfaces
 */
import type { UnlinkedOffer } from '../../domain/entities/unlinked-offer.entity';
import type {
  PaginatedUnlinkedOffers,
  UnlinkedOfferFilters,
} from '../../domain/types/unlinked-offer.types';

export interface LinkOfferInput {
  connectionId: string;
  externalOfferId: string;
  variantId: string;
}

export interface IUnlinkedOffersService {
  list(
    filters: UnlinkedOfferFilters,
    pagination: { limit: number; offset: number }
  ): Promise<PaginatedUnlinkedOffers<UnlinkedOffer>>;

  count(filters: UnlinkedOfferFilters): Promise<number>;

  /**
   * Link one listed offer to the product a person picked. Linking it again to
   * the same product succeeds.
   *
   * @throws OfferLinkRefusedException when the offer is not on the list, the
   * product does not exist, or the offer already has another product.
   */
  link(input: LinkOfferInput): Promise<void>;
}
