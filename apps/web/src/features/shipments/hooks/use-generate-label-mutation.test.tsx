/**
 * useGenerateLabelMutation (#4517) - a bought label re-reads the order too, so
 * the label card does not wait for a page reload.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ordersQueryKeys } from '../../orders';
import { shipmentsQueryKeys } from '../api/shipments.query-keys';
import type { GenerateLabelInput } from '../api/shipments.types';
import { useGenerateLabelMutation } from './use-generate-label-mutation';

const generateLabel = vi.fn();

vi.mock('../../../app/api/api-client-provider', () => ({
  useApiClient: () => ({ shipments: { generateLabel } }),
}));

describe('useGenerateLabelMutation', () => {
  it('should re-read the shipments and the order after a label is bought', async () => {
    generateLabel.mockResolvedValue({ shipment: { id: 's1' } });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useGenerateLabelMutation(), { wrapper });

    await act(() => result.current.mutateAsync({ orderId: 'ol_order_1' } as GenerateLabelInput));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: shipmentsQueryKeys.all });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ordersQueryKeys.all });
  });

  it('should re-read the order after a refused purchase too, which still records a failed shipment', async () => {
    generateLabel.mockRejectedValue(new Error('refused'));
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useGenerateLabelMutation(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ orderId: 'ol_order_1' } as GenerateLabelInput).catch(() => undefined);
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: shipmentsQueryKeys.all });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ordersQueryKeys.all });
  });
});
