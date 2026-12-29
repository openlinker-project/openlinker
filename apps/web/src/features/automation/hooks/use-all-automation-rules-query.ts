import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { automationQueryKeys } from '../api/automation.query-keys';
import type { ParsedAutomationRules } from '../api/automation.schema';
import { useApiClient } from '../../../app/api/api-client-provider';

/**
 * Every rule, active and inactive, each with its newest run (#4397, #4419).
 *
 * One request for the whole index. The per-trigger query stays for the trigger
 * page, which is the only place that wants one event's rules alone.
 */
export function useAllAutomationRulesQuery(options?: {
  enabled?: boolean;
}): UseQueryResult<ParsedAutomationRules> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: automationQueryKeys.listAll(),
    queryFn: () => apiClient.automations.listAll(),
    ...options,
  });
}
