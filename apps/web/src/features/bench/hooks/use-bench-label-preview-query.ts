/**
 * Bench label preview query (#4332)
 *
 * Reads the label for a parcel to LOOK at it, through the preview route that
 * never marks the label printed. The query key is separate from the print
 * path, and nothing here calls the stamping route.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';

export interface BenchLabelPreview {
  blob: Blob | null;
  isLoading: boolean;
  isError: boolean;
}

export function useBenchLabelPreviewQuery(workId: string, enabled: boolean): BenchLabelPreview {
  const apiClient = useApiClient();
  const query = useQuery({
    queryKey: ['bench', 'label-preview', workId],
    queryFn: () => apiClient.bench.downloadLabelPreview(workId),
    enabled,
    // The label of a box does not change under the packer; a replaced label is a
    // new shipment and the parcel read invalidates by its own keys.
    staleTime: 60_000,
    retry: false,
  });
  return { blob: query.data ?? null, isLoading: query.isLoading, isError: query.isError };
}
