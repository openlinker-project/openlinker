/**
 * Bundle Master Sync Service Interface (#3932)
 *
 * @module libs/core/src/products/application/services
 */
import type { BundleDefinition } from '../../domain/types/bundle.types';
import type {
  BundleMasterImportStatus,
  ImportedBundleDefinition,
  SyncedMasterProduct,
} from '../../domain/types/bundle-master-import.types';
import type { ProductMasterPort } from '../../domain/ports/product-master.port';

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

/** The master bundles whose last import changed nothing that needs a person. */
export interface BundleMasterImportAttention {
  /** Newest first, at most the limit asked for. */
  items: BundleMasterImportStatus[];
  /** How many there are in total. */
  total: number;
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
   * the variant had none), now. Never edits an existing version: open orders keep
   * theirs. Gift settings of components still in the bundle are kept. The version
   * is recorded as an import, so the next automatic import follows the master again.
   */
  syncFromMaster(variantId: string): Promise<BundleDefinition>;

  /**
   * Import the composition of every product the master sync has just written,
   * through the sync's own adapter so a master that prefetched the page answers
   * from what it read. Nothing happens for a master that cannot read bundles.
   *
   * Creates or updates a definition only when the composition can be used, the
   * bundle product has one variant, and the definition was neither changed (parts
   * or quantities) nor deleted in OpenLinker. Every other case leaves the
   * definition as it is and records why. A product the master no longer sells as
   * a bundle loses its record; its definition is kept.
   *
   * Never throws: a failed read is logged and leaves the last record unchanged.
   * Returns the versions it wrote, so the caller can republish their stock.
   */
  importAfterProductSync(
    connectionId: string,
    adapter: ProductMasterPort,
    products: readonly SyncedMasterProduct[]
  ): Promise<ImportedBundleDefinition[]>;

  /** What the last automatic import did for this bundle variant, or `null`. */
  getImportStatus(variantId: string): Promise<BundleMasterImportStatus | null>;

  /** The master bundles that were refused or kept by the last import. */
  listImportsNeedingAttention(limit: number): Promise<BundleMasterImportAttention>;
}
