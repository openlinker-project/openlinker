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

/** The regular gross price, before any promotion. It is the price a write changes. */
export interface VonHalskyOfferPrice {
  readonly grossAmount: number;
  readonly currency: string;
}

export interface VonHalskyValidationError {
  readonly code: string;
  readonly message: string | null;
}

export interface VonHalskyOffer {
  readonly id: string;
  /** Verbatim. InPost can add a status that this plugin does not know. */
  readonly status: string;
  /** The seller's own reference. */
  readonly externalId: string | null;
  readonly ean: string | null;
  /** Verbatim, for example `UNIT` or `PAIR`. A stock write must send it back. */
  readonly stockUnit: string | null;
  /** Null when InPost sent no usable number. Never read it as zero. */
  readonly stockQuantity: number | null;
  readonly price: VonHalskyOfferPrice | null;
  /** Verbatim, for example `23%`. A price write must send it back. */
  readonly taxRateInfo: string | null;
  /** Verbatim container deposits, or null. A price write must send them back. */
  readonly deposits: readonly unknown[] | null;
  readonly validationErrors: readonly VonHalskyValidationError[];
  readonly rejectionReasons: readonly string[];
}
