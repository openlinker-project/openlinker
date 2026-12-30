/**
 * Unlinked Offers Service (#4749)
 *
 * The list of marketplace offers without a product, and the link a person makes
 * from it. The automatic links are `OfferMappingSyncService`'s.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IUnlinkedOffersService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  IIdentifierMappingService,
  MappingAlreadyExistsError,
} from '@openlinker/core/identifier-mapping';
import { IProductsService, PRODUCTS_SERVICE_TOKEN } from '@openlinker/core/products';
import { UNLINKED_OFFER_REPOSITORY_TOKEN } from '../../listings.tokens';
import type { UnlinkedOffer } from '../../domain/entities/unlinked-offer.entity';
import { OfferLinkRefusedException } from '../../domain/exceptions/unlinked-offer.exceptions';
import { UnlinkedOfferRepositoryPort } from '../../domain/ports/unlinked-offer-repository.port';
import type {
  PaginatedUnlinkedOffers,
  UnlinkedOfferFilters,
} from '../../domain/types/unlinked-offer.types';
import type {
  IUnlinkedOffersService,
  LinkOfferInput,
} from '../interfaces/unlinked-offers.service.interface';

@Injectable()
export class UnlinkedOffersService implements IUnlinkedOffersService {
  constructor(
    @Inject(UNLINKED_OFFER_REPOSITORY_TOKEN)
    private readonly unlinkedOffers: UnlinkedOfferRepositoryPort,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService
  ) {}

  list(
    filters: UnlinkedOfferFilters,
    pagination: { limit: number; offset: number }
  ): Promise<PaginatedUnlinkedOffers<UnlinkedOffer>> {
    return this.unlinkedOffers.findMany(filters, pagination);
  }

  count(filters: UnlinkedOfferFilters): Promise<number> {
    return this.unlinkedOffers.countMany(filters);
  }

  async link({ connectionId, externalOfferId, variantId }: LinkOfferInput): Promise<void> {
    const variant = await this.products.getVariant(variantId);
    if (!variant || variant.isStale) {
      throw new OfferLinkRefusedException(
        'variant-not-found',
        `Variant ${variantId} does not exist`
      );
    }

    const current = await this.identifierMapping.getInternalId(
      CORE_ENTITY_TYPE.Offer,
      externalOfferId,
      connectionId
    );
    if (current === null) {
      // Only an offer a scan has read: a typed-in number must not become a link.
      if (!(await this.unlinkedOffers.findOne(connectionId, externalOfferId))) {
        throw new OfferLinkRefusedException(
          'offer-not-found',
          `Offer ${externalOfferId} is not a known offer of connection ${connectionId}`
        );
      }
      try {
        await this.identifierMapping.createMapping(
          CORE_ENTITY_TYPE.Offer,
          externalOfferId,
          connectionId,
          variant.id
        );
      } catch (error) {
        if (!(error instanceof MappingAlreadyExistsError)) throw error;
        this.assertSameProduct(externalOfferId, error.existingInternalId, variant.id);
      }
    } else {
      this.assertSameProduct(externalOfferId, current, variant.id);
    }

    await this.unlinkedOffers.remove(connectionId, [externalOfferId]);
  }

  private assertSameProduct(externalOfferId: string, linkedTo: string, variantId: string): void {
    if (linkedTo !== variantId) {
      throw new OfferLinkRefusedException(
        'offer-already-linked',
        `Offer ${externalOfferId} is already linked to another product`
      );
    }
  }
}
