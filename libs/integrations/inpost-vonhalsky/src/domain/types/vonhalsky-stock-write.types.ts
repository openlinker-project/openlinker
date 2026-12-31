/**
 * InPost Von Halsky Stock Write Types
 *
 * The life of one expected quantity, kept per offer:
 *
 *   - `pending`: OpenLinker wrote the quantity, or is about to. No read of the
 *     offer has settled it yet.
 *   - `confirmed`: InPost showed exactly this quantity.
 *   - `lower`: InPost showed fewer units. A sale explains that, because InPost
 *     lowers the stock by itself, so this is not a failure. It is not a
 *     confirmation either, because the quantity alone cannot prove the write.
 *   - `failed`: InPost showed more units, has no such offer, or refused the
 *     write.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */
export const VonHalskyStockWriteStatusValues = ['pending', 'confirmed', 'lower', 'failed'] as const;
export type VonHalskyStockWriteStatus = (typeof VonHalskyStockWriteStatusValues)[number];

export interface VonHalskyExpectedStock {
  readonly offerId: string;
  readonly quantity: number;
  /** What the offer showed just before the write; null when InPost did not say. */
  readonly quantityBefore: number | null;
}

/** One version of an expected quantity. A newer write for the offer makes it stale. */
export interface VonHalskyStockWriteRef {
  readonly id: string;
  readonly version: number;
}

export interface VonHalskySentStock extends VonHalskyStockWriteRef {
  /** Null for a write without a command, or when InPost named none. */
  readonly commandId: string | null;
}

export interface VonHalskyStockOutcome extends VonHalskyStockWriteRef {
  readonly status: Exclude<VonHalskyStockWriteStatus, 'pending'>;
  /** What InPost showed; null when no quantity was read. */
  readonly quantityRead: number | null;
  /** For an operator. Null when the quantity was confirmed. */
  readonly reason: string | null;
}
