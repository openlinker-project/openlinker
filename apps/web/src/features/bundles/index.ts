/**
 * Bundles - public surface (#3624)
 *
 * The bundle form and the small pieces other features render: the "used in"
 * list, the order's bundle line rows and the multipack hold banner.
 */
export {
  BundleForm,
  type BundleFormProps,
  type BundleSeedAdjustment,
} from './components/bundle-form';
export { MAX_COMPONENT_QUANTITY, clampSeedQuantity } from './lib/bundle-form-model';
export { BundleBulkCreator } from './components/bundle-bulk-creator';
export { MultipackHoldBanner } from './components/multipack-hold-banner';
export { BundleMasterImportProblems } from './components/bundle-master-import-problems';
export { ProductUsedInBundles } from './components/product-used-in-bundles';
export { BundleComposition } from './components/bundle-composition';
export { splitBundlePrice } from './lib/bundle-price-split';
export { bundlesQueryKeys } from './api/bundles.query-keys';
export { BundleProductPicker } from './components/bundle-product-picker';
export type { BundleProductChoice } from './lib/bundle-choice';
export { useBundleUsedInManyQuery } from './hooks/use-bundle-queries';
export { BundleVariantPicker } from './components/bundle-variant-picker';
