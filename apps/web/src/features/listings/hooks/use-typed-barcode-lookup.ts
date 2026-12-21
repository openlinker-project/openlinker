/**
 * use-typed-barcode-lookup (#4615)
 *
 * The Resolve step looks up each variant's master barcode in the destination's
 * catalogue. A barcode the operator types in the row editor afterwards was
 * never looked up, so the wizard could not tell whether the offer links an
 * existing card or creates a new one, and the new-card checks (Empik: image,
 * description, required attributes) stayed silent. This hook looks each typed
 * barcode up through the same batch route, one EAN per query so an answer is
 * cached per barcode.
 *
 * A match found only through a category mapping is not a card, so it reads as
 * `no-card`. A failed or `unavailable` lookup reads as `unknown`, never as
 * "no card": the row then falls back to what it did before.
 *
 * @module apps/web/src/features/listings/hooks
 */
import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type { EanMatchResult } from '../api/listings.types';

export interface TypedBarcodeLookupItem {
  variantId: string;
  ean: string;
}

export interface TypedBarcodeLookup {
  ean: string;
  state: 'pending' | 'card' | 'no-card' | 'unknown';
}

/** Same window as the Resolve step's own category answers. */
export const TYPED_BARCODE_LOOKUP_STALE_TIME_MS = 10 * 60 * 1000;

export function lookupStateOf(result: EanMatchResult | undefined): TypedBarcodeLookup['state'] {
  if (!result) return 'unknown';
  switch (result.kind) {
    case 'matched':
      return result.method === 'category_mapping' ? 'no-card' : 'card';
    case 'multi-match':
      return 'card';
    case 'no-match':
      return 'no-card';
    default:
      return 'unknown';
  }
}

export function useTypedBarcodeLookup(
  connectionId: string | null | undefined,
  items: readonly TypedBarcodeLookupItem[],
): ReadonlyMap<string, TypedBarcodeLookup> {
  const apiClient = useApiClient();
  // Keyed by content: callers derive `items` from rows on every render.
  const eansKey = [...new Set(items.map((item) => item.ean))].sort().join(',');
  const itemsKey = items.map((item) => `${item.variantId}:${item.ean}`).join(',');
  const eans = useMemo(() => (eansKey === '' ? [] : eansKey.split(',')), [eansKey]);

  const queries = useQueries({
    queries: eans.map((ean) => ({
      queryKey: listingsQueryKeys.typedBarcodeLookup(connectionId ?? '', ean),
      queryFn: async (): Promise<TypedBarcodeLookup['state']> => {
        const response = await apiClient.listings.resolveCategoriesBatch(connectionId as string, {
          items: [{ variantId: ean, ean }],
        });
        return lookupStateOf(response.results[ean]);
      },
      enabled: Boolean(connectionId),
      staleTime: TYPED_BARCODE_LOOKUP_STALE_TIME_MS,
      retry: false,
    })),
  });
  const stamp = queries.map((query) => `${query.status}:${query.dataUpdatedAt}`).join('|');

  return useMemo(() => {
    const byEan = new Map<string, TypedBarcodeLookup['state']>();
    queries.forEach((query, index) => {
      const ean = eans[index];
      if (ean === undefined) return;
      byEan.set(ean, query.isError ? 'unknown' : (query.data ?? 'pending'));
    });
    const out = new Map<string, TypedBarcodeLookup>();
    for (const item of items) {
      out.set(item.variantId, { ean: item.ean, state: byEan.get(item.ean) ?? 'pending' });
    }
    return out;
    // `stamp` stands for `queries`, whose identity changes every render, and
    // `itemsKey` for `items`.
  }, [eans, stamp, itemsKey]);
}
