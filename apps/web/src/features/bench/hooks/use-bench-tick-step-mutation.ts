/**
 * Tick one packing step of a line (#4352)
 *
 * The route answers the parcel as it now stands, so the surface re-renders from
 * it without waiting for a poll. Idempotent server-side: ticking an already
 * ticked step is a no-op that still answers.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import type { BenchParcel } from '../api/bench-parcel.types';
import { benchQueryKeys } from '../api/bench-work.query-keys';

export interface BenchTickStepInput {
  readonly workId: string;
  readonly workLineId: string;
  readonly index: number;
}

export function useBenchTickStepMutation(): UseMutationResult<
  BenchParcel,
  Error,
  BenchTickStepInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ workId, workLineId, index }: BenchTickStepInput) =>
      apiClient.bench.tickPackingStep(workId, workLineId, index),
    onSuccess: (parcel, variables) => {
      queryClient.setQueryData(benchQueryKeys.parcel(variables.workId), parcel);
      void queryClient.invalidateQueries({ queryKey: benchQueryKeys.activity(variables.workId) });
    },
  });
}
