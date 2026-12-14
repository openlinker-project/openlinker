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
  useQuery,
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.all }),
  });
}

export function useCourierHandoversQuery(
  connectionId: string,
  since: string,
): UseQueryResult<CourierHandover[]> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: shipmentsQueryKeys.courierHandovers(connectionId, since),
    queryFn: () => apiClient.shipments.listHandovers(connectionId, since),
  });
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
    [apiClient],
  );
  return { download, isDownloading, error };
}
