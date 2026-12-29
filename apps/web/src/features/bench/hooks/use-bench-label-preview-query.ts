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
import { benchQueryKeys } from '../api/bench-work.query-keys';

export interface BenchLabelPreview {
  blob: Blob | null;
  isLoading: boolean;
  isError: boolean;
}

export function useBenchLabelPreviewQuery(
  workId: string,
  shipmentId: string | null,
  enabled: boolean
): BenchLabelPreview {
  const apiClient = useApiClient();
  const query = useQuery({
    queryKey: benchQueryKeys.labelPreview(workId, shipmentId ?? ''),
    queryFn: () => apiClient.bench.downloadLabelPreview(workId),
    enabled: enabled && shipmentId !== null,
    // A replaced label is a new shipment, so it is a new key: the cached bytes of
    // the voided label are never shown for the new one.
    staleTime: 60_000,
    retry: false,
  });
  return { blob: query.data ?? null, isLoading: query.isLoading, isError: query.isError };
}
