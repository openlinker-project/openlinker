/**
 * Bundle Stock Write-Back Service Interface
 *
 * Keeps the own stock of a bundle product in its product master equal to what
 * its components allow, for a bundle whose composition only OpenLinker knows
 * (the shop sells it under its own SKU and cannot compute it).
 *
 * @module libs/core/src/inventory/application/services
 */

export const BundleStockWriteBackOutcomeValues = [
  /** The master now holds the computed number. */
  'written',
  /** The master already held it. */
  'unchanged',
  /** The variant is not a bundle. */
  'not-a-bundle',
  /** No single master owns the bundle product's own stock. */
  'no-owner',
  /** The master composes this bundle itself and keeps its stock. */
  'native-bundle',
  /** Another write-back of this bundle is in flight; the propagation job retries. */
  'contended',
  /** The master refuses this write and a retry would be refused again; logged, not retried. */
  'rejected',
  /** The master could not be read or written; logged, the propagation job retries. */
  'failed',
] as const;
export type BundleStockWriteBackOutcome = (typeof BundleStockWriteBackOutcomeValues)[number];

export interface BundleStockWriteBackInput {
  readonly productId: string;
  readonly variantId: string;
  /** The bundle's available-to-promise, computed from its components. */
  readonly quantity: number;
}

export interface IBundleStockWriteBackService {
  /**
   * Never throws. The caller retries its job on `contended` / `failed`: the
   * propagation is event-driven with no cron backstop.
   */
  writeBack(input: BundleStockWriteBackInput): Promise<BundleStockWriteBackOutcome>;

  /**
   * Queue one propagation of the bundle after its composition changed, so its
   * channels and its own shop get the number the new composition allows now,
   * not at the next component stock change (which can be days away for a slow
   * mover). `changeRef` makes the job key unique per change (a definition
   * version, or a retirement). Best-effort: logs, never throws.
   */
  requestRepublish(input: { productId: string; variantId: string; changeRef: string }): Promise<void>;
}
