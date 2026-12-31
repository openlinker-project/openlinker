/**
 * Bundles API client (#3624)
 *
 * @module apps/web/src/features/bundles/api
 */
import type {
  BundleComponentInput,
  BundleCreated,
  BundleCreationTarget,
  CreateBundleProductInput,
  CreatedBundleProduct,
  BundleDefinition,
  BundleDetail,
  BundleHistoryEntry,
  BundleMasterImportAttention,
  BundleUsedIn,
  MultipackConfirmed,
} from './bundles.types';

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export interface BundlesApi {
  /** The definitions among these variants; empty means none is a bundle (no 404 probe). */
  findMany: (variantIds: readonly string[]) => Promise<BundleDefinition[]>;
  get: (variantId: string) => Promise<BundleDetail>;
  history: (variantId: string) => Promise<BundleHistoryEntry[]>;
  usedIn: (variantId: string) => Promise<BundleUsedIn[]>;
  /** One request for every variant of a product. */
  usedInMany: (variantIds: readonly string[]) => Promise<BundleUsedIn[]>;
  create: (variantId: string, components: BundleComponentInput[]) => Promise<BundleCreated>;
  update: (variantId: string, components: BundleComponentInput[]) => Promise<BundleDefinition>;
  /**
   * Writes the master's composition as the next version now (#3932). The product
   * sync also imports it by itself (#4770); this one also overrides a definition
   * changed in OpenLinker.
   */
  syncFromMaster: (variantId: string) => Promise<BundleDefinition>;
  /** Bundles in the product master the automatic import did not take (#4770). */
  masterImports: () => Promise<BundleMasterImportAttention>;
  /** Product masters, and whether each can create a product from OpenLinker (#3935). */
  creationTargets: () => Promise<BundleCreationTarget[]>;
  /** Creates the product a new bundle is sold as, at a product master (#3935). */
  createProduct: (input: CreateBundleProductInput) => Promise<CreatedBundleProduct>;
  /** "This offer sells N x product": lets every held multipack order continue. */
  confirmMultipack: (variantId: string, packQuantity: number) => Promise<MultipackConfirmed>;
}

export function createBundlesApi(request: ApiRequest): BundlesApi {
  return {
    findMany: (variantIds) =>
      request<BundleDefinition[]>(`/bundle-definitions?variantIds=${encodeURIComponent(variantIds.join(','))}`),
    get: (variantId) => request<BundleDetail>(`/bundle-definitions/${encodeURIComponent(variantId)}`),
    history: (variantId) =>
      request<BundleHistoryEntry[]>(`/bundle-definitions/${encodeURIComponent(variantId)}/history`),
    usedIn: (variantId) =>
      request<BundleUsedIn[]>(`/bundle-definitions/used-in/${encodeURIComponent(variantId)}`),
    usedInMany: (variantIds) =>
      request<BundleUsedIn[]>(
        `/bundle-definitions/used-in?variantIds=${encodeURIComponent(variantIds.join(','))}`,
      ),
    create: (variantId, components) =>
      request<BundleCreated>('/bundle-definitions', {
        method: 'POST',
        body: JSON.stringify({ variantId, components }),
      }),
    update: (variantId, components) =>
      request<BundleDefinition>(`/bundle-definitions/${encodeURIComponent(variantId)}`, {
        method: 'PUT',
        body: JSON.stringify({ components }),
      }),
    syncFromMaster: (variantId) =>
      request<BundleDefinition>(`/bundle-definitions/${encodeURIComponent(variantId)}/sync-from-master`, {
        method: 'POST',
      }),
    masterImports: () => request<BundleMasterImportAttention>('/bundle-definitions/master-imports'),
    creationTargets: () => request<BundleCreationTarget[]>('/bundle-product-creation/targets'),
    createProduct: (input) =>
      request<CreatedBundleProduct>('/bundle-product-creation/products', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    confirmMultipack: (variantId, packQuantity) =>
      request<MultipackConfirmed>('/bundle-definitions/multipack-confirmations', {
        method: 'POST',
        body: JSON.stringify({ variantId, packQuantity }),
      }),
  };
}
