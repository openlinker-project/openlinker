/**
 * Catalogue Stream Service Interface (#4710)
 *
 * Keeps the products of a shop in step with its master catalogue. Publishing itself goes
 * through `IProductPublishEnqueueService`, the path the wizard uses.
 *
 * @module libs/core/src/listings/application/interfaces
 */
import type {
  CatalogueStreamAttention,
  CatalogueStreamOverview,
  CatalogueStreamRunInput,
  CatalogueStreamRunResult,
} from '../../domain/types/catalogue-stream.types';

export interface ICatalogueStreamService {
  /**
   * Walk the catalogue from `cursor` and start at most `budget` publishes. A variant
   * whose publish could not be queued ends the run by throwing, with the cursor still
   * before it, so no variant is skipped.
   */
  run(connectionId: string, input: CatalogueStreamRunInput): Promise<CatalogueStreamRunResult>;

  /** The setting, whether it can work here, the counts and the newest refusals. */
  getOverview(connectionId: string): Promise<CatalogueStreamOverview>;

  /** Shops with the stream on that refused something, for the operator's notification. */
  listAttention(): Promise<CatalogueStreamAttention[]>;

  /** Send the refused variants again on the next run. Returns how many. */
  resendRefused(connectionId: string): Promise<number>;
}
