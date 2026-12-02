/**
 * "Cannot find the product" at the bench (#4353): a hold or a note to the office
 *
 * Both answer the parcel as it now stands. A hold turns it into `held` (the stage
 * then shows the held blocker); a report leaves it open and adds the office note.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import type { BenchParcel } from '../api/bench-parcel.types';
import { benchQueryKeys } from '../api/bench-work.query-keys';
import type { BenchShelfRule } from '../lib/bench-shelf-rule';

export interface BenchNotFoundInput {
  readonly rule: BenchShelfRule;
  readonly workId: string;
  readonly workLineId: string;
  readonly version: number;
}

export function useBenchNotFoundMutation(): UseMutationResult<
  BenchParcel,
  Error,
  BenchNotFoundInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ rule, workId, workLineId, version }: BenchNotFoundInput) =>
      rule === 'hold'
        ? apiClient.bench.placeBenchHold(workId, { workLineId, version })
        : apiClient.bench.reportProductNotFound(workId, { workLineId }),
    onSuccess: (parcel, variables) => {
      queryClient.setQueryData(benchQueryKeys.parcel(variables.workId), parcel);
      void queryClient.invalidateQueries({ queryKey: benchQueryKeys.work() });
      void queryClient.invalidateQueries({ queryKey: benchQueryKeys.activity(variables.workId) });
    },
  });
}
