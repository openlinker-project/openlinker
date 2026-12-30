/**
 * useFirmsQuery
 *
 * The firms, for the places outside the connections page that name one. A role
 * that may not read firms gets nothing.
 *
 * @module features/firms/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useIsPackerSession } from '../../../shared/auth/use-permission';
import type { Firm } from '../api/firms.types';
import { firmsQueryKeys } from '../api/firms.query-keys';

export function useFirmsQuery(): UseQueryResult<Firm[]> {
  const api = useApiClient();
  const isPacker = useIsPackerSession();
  return useQuery({
    queryKey: firmsQueryKeys.list,
    queryFn: () => api.firms.list(),
    enabled: !isPacker,
    staleTime: Infinity,
  });
}
