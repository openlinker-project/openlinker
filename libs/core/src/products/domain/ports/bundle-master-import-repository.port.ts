/**
 * Bundle Master Import Repository Port (#4770)
 *
 * Persistence contract for the result of the last automatic import of each
 * master bundle's composition.
 *
 * @module libs/core/src/products/domain/ports
 */
import type { BundleMasterImportStatus } from '../types/bundle-master-import.types';

export interface BundleMasterImportRepositoryPort {
  /** Write the result for one master bundle, replacing the previous one. */
  record(status: BundleMasterImportStatus): Promise<void>;

  /**
   * Remove the results for these master products (the master no longer sells
   * them as bundles). One statement for the whole list.
   */
  removeForProducts(connectionId: string, externalProductIds: readonly string[]): Promise<void>;

  /** The results whose definition variant is one of `variantIds`. */
  findByVariantIds(variantIds: readonly string[]): Promise<BundleMasterImportStatus[]>;

  /** The `refused` and `kept` results, newest first, at most `limit`. */
  listNeedingAttention(limit: number): Promise<BundleMasterImportStatus[]>;

  /** How many `refused` and `kept` results there are. */
  countNeedingAttention(): Promise<number>;
}
