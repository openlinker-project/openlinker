/**
 * InPost Von Halsky Offer Types
 *
 * The parts of an offer that this plugin reads.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/**
 * The statuses of an offer that OpenLinker links. A `CLOSED` offer cannot sell,
 * and InPost answers 404 to a write on a `REJECTED` one.
 */
export const VonHalskyLinkableOfferStatusValues = ['PUBLISHED', 'SOLDOUT', 'PENDING'] as const;
export type VonHalskyLinkableOfferStatus = (typeof VonHalskyLinkableOfferStatusValues)[number];

export interface VonHalskyOffer {
  readonly id: string;
  /** Verbatim. InPost can add a status that this plugin does not know. */
  readonly status: string;
  /** The seller's own reference. */
  readonly externalId: string | null;
  readonly ean: string | null;
  /** Verbatim, for example `UNIT` or `PAIR`. A stock write must send it back. */
  readonly stockUnit: string | null;
}
