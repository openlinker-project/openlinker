/**
 * The exchange mutations (#4624 E5): the page re-reads the return after an
 * exchange even when nothing is left to refund, so it cannot be clicked twice.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCreateExchangeMutation, useResolveExchangeMutation } from './use-exchange-mutations';
import { ApiClientProvider } from '../../../app/api/api-client-provider';
import { createMockApiClient } from '../../../test/test-utils';
import { returnsQueryKeys } from '../api/returns.query-keys';

const RETURN_ID = 'ol_return_1';

function setup() {
  const returns = {
    createExchange: vi
      .fn()
      .mockResolvedValue({
        connectionId: 'ps',
        externalOrderId: 'PS-77',
        value: 79.99,
        currency: 'PLN',
        topUp: 0,
      }),
    resolveExchange: vi.fn().mockResolvedValue({ externalOrderId: null }),
  };
  const apiClient = createMockApiClient({ returns });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  const create = renderHook(() => useCreateExchangeMutation(RETURN_ID), { wrapper }).result;
  const resolve = renderHook(() => useResolveExchangeMutation(RETURN_ID), { wrapper }).result;
  return { returns, invalidateSpy, create, resolve };
}

function expectRefreshed(invalidateSpy: ReturnType<typeof vi.spyOn>): void {
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: returnsQueryKeys.detail(RETURN_ID) });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: returnsQueryKeys.all });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['orders'] });
}

describe('useCreateExchangeMutation (#4624 E5)', () => {
  it('should refresh the return, the list and the orders when an even swap leaves nothing to refund', async () => {
    const { returns, invalidateSpy, create } = setup();

    create.current.mutate({ connectionId: 'ps', items: [{ variantId: 'v-shirt-m', quantity: 1 }] });

    await waitFor(() => expect(create.current.isSuccess).toBe(true));
    expect(returns.createExchange).toHaveBeenCalledWith(RETURN_ID, {
      connectionId: 'ps',
      items: [{ variantId: 'v-shirt-m', quantity: 1 }],
    });
    expectRefreshed(invalidateSpy);
  });

  it('should still refresh when the exchange ends in doubt', async () => {
    const { returns, invalidateSpy, create } = setup();
    returns.createExchange.mockRejectedValueOnce(new Error('in doubt'));

    create.current.mutate({ connectionId: 'ps', items: [{ variantId: 'v-shirt-m', quantity: 1 }] });

    await waitFor(() => expect(create.current.isError).toBe(true));
    expectRefreshed(invalidateSpy);
  });
});

describe('useResolveExchangeMutation (#4624 E5)', () => {
  it('should send the answer and refresh when the operator says no order was created', async () => {
    const { returns, invalidateSpy, resolve } = setup();

    resolve.current.mutate({ notCreated: true });

    await waitFor(() => expect(resolve.current.isSuccess).toBe(true));
    expect(returns.resolveExchange).toHaveBeenCalledWith(RETURN_ID, { notCreated: true });
    expectRefreshed(invalidateSpy);
  });
});
