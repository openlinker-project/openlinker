import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { automationQueryKeys } from '../api/automation.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

/**
 * How many firings need an operator's decision (#4398).
 *
 * A failed read leaves `data` undefined and the caller hides the banner: the
 * count decorates pages whose real content is elsewhere, so failing the page
 * over it would be worse than showing no badge.
 */
export function useAutomationAttentionCountQuery(options?: {
  enabled?: boolean;
}): UseQueryResult<number> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: automationQueryKeys.attentionCount(),
    queryFn: () => apiClient.automations.getAttentionCount(),
    ...options,
  });
}
