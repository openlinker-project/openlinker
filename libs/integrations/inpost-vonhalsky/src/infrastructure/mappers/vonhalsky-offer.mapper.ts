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
  type VonHalskyOfferPrice,
} from '../../domain/types/vonhalsky-offer.types';

const LINKABLE_STATUSES: ReadonlySet<string> = new Set(VonHalskyLinkableOfferStatusValues);

function readObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readQuantity(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function readPrice(value: unknown): VonHalskyOfferPrice | null {
  const { amount, currency } = readObject(value);
  const code = readText(currency);
  return typeof amount === 'number' && Number.isFinite(amount) && code !== null
    ? { grossAmount: amount, currency: code }
    : null;
}

export function readVonHalskyOffer(answer: unknown): VonHalskyOffer {
  const { offer: rawOffer, metadata: rawMetadata } = readObject(answer);
  const offer = readObject(rawOffer);
  const metadata = readObject(rawMetadata);
  const stock = readObject(offer.stock);
  const price = readObject(offer.price);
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
    stockUnit: readText(stock.unit),
    stockQuantity: readQuantity(stock.quantity),
    price: readPrice(price.grossPrice),
    taxRateInfo: readText(price.taxRateInfo),
    deposits: Array.isArray(price.deposits) ? (price.deposits as unknown[]) : null,
    validationErrors: readList(metadata.validationErrors).flatMap((entry) => {
      const { validationCode, validationMessage } = readObject(entry);
      const code = readText(validationCode);
      const message = readText(validationMessage);
      return code === null && message === null ? [] : [{ code: code ?? '', message }];
    }),
    rejectionReasons: readList(metadata.rejectionReasons).flatMap((entry) => {
      const reason = readText(readObject(entry).reasonMessage);
      return reason === null ? [] : [reason];
    }),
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
