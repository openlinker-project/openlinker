/**
 * Bundle Master Sync Service Interface (#3932)
 *
 * @module libs/core/src/products/application/services
 */
import type { BundleDefinition } from '../../domain/types/bundle.types';

export interface MasterBundleComponentPreview {
  variantId: string;
  productId: string;
  quantity: number;
}

export interface MasterBundleComposition {
  connectionId: string;
  components: MasterBundleComponentPreview[];
}

export interface BundleReadingMaster {
  connectionId: string;
  connectionName: string;
}

export interface IBundleMasterSyncService {
  /**
   * The variant's master connection when it can read bundle compositions at all,
   * else `null`. Adapter-level only: it does not say the product IS a bundle there.
   */
  findBundleReadingMaster(variantId: string): Promise<BundleReadingMaster | null>;

  /**
   * Whether `connectionId`, as the product master of the bundle PRODUCT, itself
   * sells it as a native bundle (a Shoper zestaw, a PrestaShop pack, a Subiekt
   * komplet), so a sale in its own storefront already took the components out.
   * `false` when the connection does not map the product, is not a product
   * master, cannot read bundles, or says the product is an ordinary one - then
   * the composition exists only in OpenLinker and nothing in that shop lowered
   * the components. A transport failure propagates: an unknown answer must not
   * be read as either.
   */
  isNativeBundleInMaster(bundleProductId: string, connectionId: string): Promise<boolean>;

  /**
   * What the master currently says, without writing anything. Throws
   * `BundleMasterSyncRefusedError` with a named reason when it cannot answer.
   */
  previewComposition(variantId: string): Promise<MasterBundleComposition>;

  /**
   * Write what the master says as a NEW definition version (first definition when
   * the variant had none). Runs only on an explicit call, never on a schedule, and
   * never edits an existing version: open orders keep theirs.
   */
  syncFromMaster(variantId: string): Promise<BundleDefinition>;
}
