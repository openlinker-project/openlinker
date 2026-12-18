import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { automationQueryKeys } from '../api/automation.query-keys';
import type { AutomationRule, AutomationRuleWriteInput } from '../api/automation.types';
import { useApiClient } from '../../../app/api/api-client-provider';

export interface ReplaceAutomationInput {
  ruleId: string;
  input: AutomationRuleWriteInput;
}

/**
 * Save an edited rule in place (#4404).
 *
 * `PUT` takes the whole definition, so the composer sends all of it. Invalidates
 * the rules list, the per-trigger list, the summary and the rule's own runs: an
 * edit can change which runs belong to a card.
 */
export function useReplaceAutomationMutation(): UseMutationResult<
  AutomationRule,
  Error,
  ReplaceAutomationInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ ruleId, input }: ReplaceAutomationInput) =>
      apiClient.automations.replace(ruleId, input),
    onSuccess: (_result, { input }) => {
      void queryClient.invalidateQueries({ queryKey: automationQueryKeys.list(input.trigger) });
      void queryClient.invalidateQueries({ queryKey: automationQueryKeys.listAll() });
      void queryClient.invalidateQueries({ queryKey: automationQueryKeys.summary() });
    },
  });
}
