/**
 * Courier handover hooks (#831)
 *
 * "Przekaż kurierowi": hand one carrier account's parcels to the courier
 * (`POST /courier-handovers`), list a connection's handovers since a moment,
 * and download a stored protocol. The mutation invalidates the whole shipments
 * domain, which covers both the awaiting list and the handovers list.
 *
 * @module apps/web/src/features/shipments/hooks
 */
import { useCallback, useState } from 'react';
import {
  useMutation,
  useQueries,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { shipmentsQueryKeys } from '../api/shipments.query-keys';
import type {
  CourierHandover,
  CourierHandoverResult,
  CreateCourierHandoverInput,
} from '../api/shipments.types';
import { extensionForBlob, triggerBlobDownload } from '../lib/label-download';

export function useCourierHandoverMutation(): UseMutationResult<
  CourierHandoverResult,
  Error,
  CreateCourierHandoverInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => apiClient.shipments.handOver(input),
    // Not awaited: the caller must store the result before the refetch drops the
    // handed-over parcels, or a card whose parcels all left unmounts first and
    // its result (and protocol) is lost.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.all });
    },
  });
}

/** Each connection's handovers since a moment, one query per connection. */
/** Ask the carrier again for a handover's missing protocol; refreshes the handover lists. */
export function useRetryHandoverProtocolMutation(): UseMutationResult<
  CourierHandover,
  Error,
  string
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (handoverId) => apiClient.shipments.retryHandoverProtocol(handoverId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.all });
    },
  });
}

export function useCourierHandoversQueries(
  connectionIds: readonly string[],
  since: string
): UseQueryResult<CourierHandover[]>[] {
  const apiClient = useApiClient();
  return useQueries({
    queries: connectionIds.map((id) => courierHandoversQueryOptions(id, since, apiClient)),
  });
}

function courierHandoversQueryOptions(
  connectionId: string,
  since: string,
  apiClient: ReturnType<typeof useApiClient>
): { queryKey: readonly unknown[]; queryFn: () => Promise<CourierHandover[]> } {
  return {
    queryKey: shipmentsQueryKeys.courierHandovers(connectionId, since),
    queryFn: () => apiClient.shipments.listHandovers(connectionId, since),
  };
}

interface UseHandoverProtocolDownload {
  download: (handoverId: string) => Promise<void>;
  isDownloading: boolean;
  error: Error | null;
}

export function useHandoverProtocolDownload(): UseHandoverProtocolDownload {
  const apiClient = useApiClient();
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const download = useCallback(
    async (handoverId: string): Promise<void> => {
      setIsDownloading(true);
      setError(null);
      try {
        const blob = await apiClient.shipments.downloadHandoverProtocol(handoverId);
        triggerBlobDownload(blob, `ol-handover-protocol.${extensionForBlob(blob)}`);
      } catch (caught) {
        setError(caught instanceof Error ? caught : new Error(String(caught)));
      } finally {
        setIsDownloading(false);
      }
    },
    [apiClient]
  );
  return { download, isDownloading, error };
}
