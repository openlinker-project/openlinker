import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren, ReactElement } from 'react';
import { ApiClientProvider } from '../../../app/api/api-client-provider';
import { createMockApiClient } from '../../../test/test-utils';
import { useBenchLabelPreviewQuery } from './use-bench-label-preview-query';

function createWrapper(
  apiClient: ReturnType<typeof createMockApiClient>,
): ({ children }: PropsWithChildren) => ReactElement {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: PropsWithChildren): ReactElement {
    return (
      <ApiClientProvider client={apiClient}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </ApiClientProvider>
    );
  };
}

describe('useBenchLabelPreviewQuery', () => {
  it('should read the preview route and never the stamping print route', async () => {
    const downloadLabelPreview = vi.fn().mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    const downloadLabel = vi.fn();
    const apiClient = createMockApiClient({ bench: { downloadLabelPreview, downloadLabel } });
    const { result } = renderHook(() => useBenchLabelPreviewQuery('w-1', 'ol_shipment_1', true), {
      wrapper: createWrapper(apiClient),
    });
    await waitFor(() => expect(result.current.blob).not.toBeNull());
    expect(downloadLabelPreview).toHaveBeenCalledWith('w-1');
    expect(downloadLabel).not.toHaveBeenCalled();
  });

  it('should not fetch while disabled', () => {
    const downloadLabelPreview = vi.fn();
    const apiClient = createMockApiClient({ bench: { downloadLabelPreview } });
    renderHook(() => useBenchLabelPreviewQuery('w-1', 'ol_shipment_1', false), {
      wrapper: createWrapper(apiClient),
    });
    expect(downloadLabelPreview).not.toHaveBeenCalled();
  });

  it('should not fetch until the ready label names its shipment', () => {
    const downloadLabelPreview = vi.fn();
    const apiClient = createMockApiClient({ bench: { downloadLabelPreview } });
    renderHook(() => useBenchLabelPreviewQuery('w-1', null, true), {
      wrapper: createWrapper(apiClient),
    });
    expect(downloadLabelPreview).not.toHaveBeenCalled();
  });
});
