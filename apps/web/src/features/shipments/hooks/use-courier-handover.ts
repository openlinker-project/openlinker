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

/** Each connection's handovers in `[since, until)`, one query per connection; no `until` = up to now. */
export function useCourierHandoversQueries(
  connectionIds: readonly string[],
  since: string,
  until?: string
): UseQueryResult<CourierHandover[]>[] {
  const apiClient = useApiClient();
  return useQueries({
    queries: connectionIds.map((connectionId) => ({
      queryKey: shipmentsQueryKeys.courierHandovers(connectionId, since, until),
      queryFn: () => apiClient.shipments.listHandovers(connectionId, since, until),
    })),
  });
}

interface UseHandoverProtocolDownload {
  /** One part of the protocol; `label` names the file (DHL: the day). */
  download: (handoverId: string, part?: number, label?: string | null) => Promise<void>;
  /** Every part, one file each: what the courier signs after a handover. */
  downloadAll: (handover: CourierHandover) => Promise<void>;
  isDownloading: boolean;
  error: Error | null;
}

export function useHandoverProtocolDownload(): UseHandoverProtocolDownload {
  const apiClient = useApiClient();
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const download = useCallback(
    async (handoverId: string, part = 0, label: string | null = null): Promise<void> => {
      setIsDownloading(true);
      setError(null);
      try {
        const blob = await apiClient.shipments.downloadHandoverProtocol(handoverId, part);
        const suffix = label ? `-${label}` : '';
        triggerBlobDownload(blob, `ol-handover-protocol${suffix}.${extensionForBlob(blob)}`);
      } catch (caught) {
        setError(caught instanceof Error ? caught : new Error(String(caught)));
      } finally {
        setIsDownloading(false);
      }
    },
    [apiClient]
  );
  const downloadAll = useCallback(
    async (handover: CourierHandover): Promise<void> => {
      const parts = handover.protocols?.length ? handover.protocols : [{ part: 0, label: null }];
      for (const p of parts) await download(handover.id, p.part, p.label);
    },
    [download]
  );
  return { download, downloadAll, isDownloading, error };
}
