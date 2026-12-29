/**
 * Save Buyer Email Mutation (#3555, #4472)
 *
 * One write: the email's automation rule (`PUT /automations/:id`) with its
 * subject, formatted body, per-channel senders and on/off switch. Since #4472
 * nothing on the connection decides whether a buyer email goes out, so there
 * is no second write and no half-saved state.
 *
 * The rule is RE-READ immediately before the write: `PUT` replaces the whole
 * definition, and building it from the copy the editor loaded would undo an
 * edit made in the automation composer since. A write racing inside the
 * remaining read-to-write gap is still last-write-wins.
 *
 * @module apps/web/src/features/buyer-emails/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { automationQueryKeys, type AutomationRule } from '../../automation';
import { useApiClient } from '../../../app/api/api-client-provider';
import { getMessages, interpolate } from '../../../shared/i18n';
import { withRuleEmail, type BuyerEmailRuleContent } from '../lib/buyer-emails-config';

export class BuyerEmailSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuyerEmailSaveError';
  }
}

export interface SaveBuyerEmailTemplateInput {
  rule: AutomationRule;
  content: BuyerEmailRuleContent;
  isActive: boolean;
}

export function useSaveBuyerEmailTemplateMutation(): UseMutationResult<
  void,
  BuyerEmailSaveError,
  SaveBuyerEmailTemplateInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: SaveBuyerEmailTemplateInput): Promise<void> => {
      try {
        const fresh = await apiClient.automations.get(input.rule.id);
        await apiClient.automations.replace(fresh.id, withRuleEmail(fresh, input.content, input.isActive));
      } catch (error) {
        throw new BuyerEmailSaveError(
          interpolate(getMessages('buyer-emails').editor.saveFailed, {
            reason: describeApiError(error, 'buyer-emails'),
          }),
        );
      }
    },
    onSettled: async (_result, _error, input) => {
      await queryClient.invalidateQueries({ queryKey: automationQueryKeys.list(input.rule.trigger) });
      await queryClient.invalidateQueries({ queryKey: automationQueryKeys.all });
    },
  });
}
