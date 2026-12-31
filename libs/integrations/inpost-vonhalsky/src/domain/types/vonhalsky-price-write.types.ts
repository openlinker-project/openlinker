/**
 * InPost Von Halsky Price Write Types (#4764)
 *
 * The life of one expected price, kept per offer:
 *
 *   - `pending`: OpenLinker wrote the price, or is about to. No read of the
 *     offer has settled it yet.
 *   - `confirmed`: InPost showed exactly this price.
 *   - `failed`: InPost showed another price, has no such offer, or refused the
 *     write.
 *
 * Unlike the stock, nothing on InPost changes the price by itself, so a
 * different price is a failure and there is no `lower`.
 *
 * Amounts are in grosze (minor units), so that a comparison needs no rounding.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */
export const VonHalskyPriceWriteStatusValues = ['pending', 'confirmed', 'failed'] as const;
export type VonHalskyPriceWriteStatus = (typeof VonHalskyPriceWriteStatusValues)[number];

export interface VonHalskyExpectedPrice {
  readonly offerId: string;
  /** The regular gross price, in grosze. */
  readonly amountMinor: number;
  /** What the offer showed just before the write; null when InPost did not say. */
  readonly amountBeforeMinor: number | null;
}

/** One version of an expected price. A newer write for the offer makes it stale. */
export interface VonHalskyPriceWriteRef {
  readonly id: string;
  readonly version: number;
}

export interface VonHalskySentPrice extends VonHalskyPriceWriteRef {
  /** Null for a write without a command, or when InPost named none. */
  readonly commandId: string | null;
}

export interface VonHalskyPriceOutcome extends VonHalskyPriceWriteRef {
  readonly status: Exclude<VonHalskyPriceWriteStatus, 'pending'>;
  /** What InPost showed, in grosze; null when no price was read. */
  readonly amountReadMinor: number | null;
  /** For an operator. Null when the price was confirmed. */
  readonly reason: string | null;
}
