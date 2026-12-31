/**
 * Unlinked Offer Domain Entity (#4749)
 *
 * A marketplace offer that an offer scan read and could not link to a product.
 * It keeps the values the link rules compare, so the offer can be tried again
 * after a product import without asking the marketplace.
 *
 * @module libs/core/src/listings/domain/entities
 */
import type { OfferPublicationStatus } from '../types/offer-status-read.types';
import type { UnlinkedOfferProps, UnlinkedOfferReason } from '../types/unlinked-offer.types';

export class UnlinkedOffer {
  readonly id: string;
  readonly connectionId: string;
  readonly externalOfferId: string;
  readonly name: string | null;
  readonly externalRef: string | null;
  readonly sku: string | null;
  readonly ean: string | null;
  readonly gtin: string | null;
  readonly publicationStatus: OfferPublicationStatus | null;
  readonly reason: UnlinkedOfferReason;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;

  constructor(props: UnlinkedOfferProps) {
    this.id = props.id;
    this.connectionId = props.connectionId;
    this.externalOfferId = props.externalOfferId;
    this.name = props.name;
    this.externalRef = props.externalRef;
    this.sku = props.sku;
    this.ean = props.ean;
    this.gtin = props.gtin;
    this.publicationStatus = props.publicationStatus;
    this.reason = props.reason;
    this.firstSeenAt = props.firstSeenAt;
    this.lastSeenAt = props.lastSeenAt;
  }
}
