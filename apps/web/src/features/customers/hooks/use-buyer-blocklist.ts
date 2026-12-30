/**
 * Buyer Blocklist Hooks (#3599)
 *
 * @module apps/web/src/features/customers/hooks
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type {
  AddBuyerBlocklistEntryRequest,
  BuyerAccount,
  BuyerBlocklistEntry,
} from '../api/buyer-blocklist.types';

const blocklistKeys = {
  list: ['buyer-blocklist', 'list'] as const,
  account: (orderNumber: string) => ['buyer-blocklist', 'account', orderNumber] as const,
};

/** Admin only: pass `enabled: false` for any other role, the route refuses it. */
export function useBuyerBlocklistQuery(enabled: boolean): UseQueryResult<BuyerBlocklistEntry[]> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: blocklistKeys.list,
    queryFn: () => apiClient.buyerBlocklist.list(),
    enabled,
  });
}

/** The account behind an order number; idle while the number is empty. */
export function useBuyerAccountQuery(orderNumber: string): UseQueryResult<BuyerAccount> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: blocklistKeys.account(orderNumber),
    queryFn: () => apiClient.buyerBlocklist.findBuyerAccount(orderNumber),
    enabled: orderNumber !== '',
    retry: false,
  });
}

export function useAddBuyerBlocklistEntryMutation(): UseMutationResult<
  BuyerBlocklistEntry,
  Error,
  AddBuyerBlocklistEntryRequest
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entry) => apiClient.buyerBlocklist.add(entry),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: blocklistKeys.list }),
  });
}

export function useRemoveBuyerBlocklistEntryMutation(): UseMutationResult<void, Error, string> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entryId) => apiClient.buyerBlocklist.remove(entryId),
    // Also after a failure: "no longer on the list" means the list is stale.
    onSettled: () => queryClient.invalidateQueries({ queryKey: blocklistKeys.list }),
  });
}
