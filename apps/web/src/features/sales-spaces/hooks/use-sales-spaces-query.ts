/**
 * useSalesSpacesQuery
 *
 * The sales spaces, for the places outside the connections page that name one. A role
 * that may not read sales spaces gets nothing.
 *
 * @module features/sales-spaces/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useIsPackerSession } from '../../../shared/auth/use-permission';
import type { SalesSpace } from '../api/sales-spaces.types';
import { salesSpacesQueryKeys } from '../api/sales-spaces.query-keys';

export function useSalesSpacesQuery(): UseQueryResult<SalesSpace[]> {
  const api = useApiClient();
  const isPacker = useIsPackerSession();
  return useQuery({
    queryKey: salesSpacesQueryKeys.list,
    queryFn: () => api.salesSpaces.list(),
    enabled: !isPacker,
    staleTime: Infinity,
  });
}
