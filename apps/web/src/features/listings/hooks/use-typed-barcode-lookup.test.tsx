/**
 * use-typed-barcode-lookup tests (#4615)
 *
 * @module apps/web/src/features/listings/hooks
 */
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientProvider } from '../../../app/api/api-client-provider';
import { createMockApiClient } from '../../../test/test-utils';
import { lookupStateOf, useTypedBarcodeLookup } from './use-typed-barcode-lookup';

describe('lookupStateOf', () => {
  it('should read a card, no card, a mapping-only match and a failure apart', () => {
    expect(
      lookupStateOf({ kind: 'matched', allegroCategoryId: 'c', productCardId: 'p' }),
    ).toBe('card');
    expect(lookupStateOf({ kind: 'multi-match', candidates: [] })).toBe('card');
    expect(lookupStateOf({ kind: 'no-match' })).toBe('no-card');
    expect(
      lookupStateOf({
        kind: 'matched',
        allegroCategoryId: 'c',
        productCardId: '',
        method: 'category_mapping',
      }),
    ).toBe('no-card');
    expect(lookupStateOf({ kind: 'unavailable' })).toBe('unknown');
    expect(lookupStateOf(undefined)).toBe('unknown');
  });
});

describe('useTypedBarcodeLookup', () => {
  afterEach(cleanup);

  it('should look each typed barcode up once and report it per variant', async () => {
    const resolveCategoriesBatch = vi.fn().mockResolvedValue({
      results: { '5907436063553': { kind: 'no-match' } },
    });
    const apiClient = createMockApiClient();
    (apiClient.listings.resolveCategoriesBatch as ReturnType<typeof vi.fn>) = resolveCategoriesBatch;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
      <ApiClientProvider client={apiClient}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </ApiClientProvider>
    );
    const items = [
      { variantId: 'v1', ean: '5907436063553' },
      { variantId: 'v2', ean: '5907436063553' },
    ];

    const { result } = renderHook(() => useTypedBarcodeLookup('conn-1', items), { wrapper });

    expect(result.current.get('v1')).toEqual({ ean: '5907436063553', state: 'pending' });
    await waitFor(() => expect(result.current.get('v2')?.state).toBe('no-card'));
    expect(resolveCategoriesBatch).toHaveBeenCalledTimes(1);
    expect(resolveCategoriesBatch).toHaveBeenCalledWith('conn-1', {
      items: [{ variantId: '5907436063553', ean: '5907436063553' }],
    });
  });
});
