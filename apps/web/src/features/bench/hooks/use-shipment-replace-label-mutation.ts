/**
 * Replace the label on a shipment from the order page
 *
 * The order page's door to the same replacement the bench makes through its work. A refusal resolves, so the dialog
 * can say which one it was, and leaves the old label untouched (nothing is refetched). `replaced` and
 * `cancelled-not-replaced` changed the shipments, and a failure may have landed after the old label was cancelled, so
 * those refetch what the server now holds.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { shipmentsQueryKeys } from '../../shipments';
import type { BenchLabelReplaceInput, BenchLabelReplaceResult } from '../api/bench-parcel.types';

export interface ShipmentReplaceLabelVariables {
  readonly shipmentId: string;
  readonly input: BenchLabelReplaceInput;
}

export function useShipmentReplaceLabelMutation(): UseMutationResult<
  BenchLabelReplaceResult,
  Error,
  ShipmentReplaceLabelVariables
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const refetch = (): void => {
    void queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.all });
  };

  return useMutation({
    mutationFn: ({ shipmentId, input }: ShipmentReplaceLabelVariables) =>
      apiClient.bench.replaceShipmentLabel(shipmentId, input),
    onSuccess: (result) => {
      if (result.outcome !== 'refused') refetch();
    },
    onError: refetch,
  });
}
