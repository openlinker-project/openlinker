export const bundlesQueryKeys = {
  all: ['bundles'] as const,
  creationTargets: ['bundles', 'creation-targets'] as const,
  probe: (variantIds: readonly string[]) => ['bundles', 'probe', [...variantIds].sort().join(',')] as const,
  detail: (variantId: string) => ['bundles', 'detail', variantId] as const,
  masterImports: ['bundles', 'master-imports'] as const,
  history: (variantId: string) => ['bundles', 'history', variantId] as const,
  usedIn: (variantId: string) => ['bundles', 'used-in', variantId] as const,
  usedInMany: (variantIds: readonly string[]) =>
    ['bundles', 'used-in-many', [...variantIds].sort().join(',')] as const,
};
