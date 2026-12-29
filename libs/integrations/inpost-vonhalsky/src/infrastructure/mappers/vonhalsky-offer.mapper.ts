/**
 * InPost Von Halsky Offer Mapper
 *
 * Reads one offer answer, `{ offer, metadata }`. A list row and a single read
 * have the same shape.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import type { OfferFeedItem } from '@openlinker/core/listings';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  VonHalskyLinkableOfferStatusValues,
  type VonHalskyOffer,
} from '../../domain/types/vonhalsky-offer.types';

const LINKABLE_STATUSES: ReadonlySet<string> = new Set(VonHalskyLinkableOfferStatusValues);

function readObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function readVonHalskyOffer(answer: unknown): VonHalskyOffer {
  const offer = readObject(readObject(answer).offer);
  const id = readText(offer.id);
  const status = readText(offer.status);
  if (id === null || status === null) {
    throw new VonHalskyUnreadableAnswerException(`an offer has no ${id === null ? 'id' : 'status'}`);
  }
  return {
    id,
    status,
    externalId: readText(offer.externalId),
    ean: readText(readObject(offer.product).ean),
    stockUnit: readText(readObject(offer.stock).unit),
  };
}

export function isLinkableVonHalskyOffer(offer: VonHalskyOffer): boolean {
  return LINKABLE_STATUSES.has(offer.status);
}

/**
 * The SKU is left out. InPost can attach an offer to an existing product card,
 * so the SKU in the answer can belong to another seller. Core matches a SKU
 * before an EAN, so a foreign SKU could link the wrong product.
 */
export function toVonHalskyOfferFeedItem(offer: VonHalskyOffer): OfferFeedItem {
  return { offerId: offer.id, externalRef: offer.externalId, ean: offer.ean };
}
