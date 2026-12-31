/**
 * Buyer-message writes (#3609): reply, mark read, Amazon message type,
 * customer note, email, check now. Each refreshes what it changed.
 *
 * @module apps/web/src/features/buyer-messages/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { buyerMessagesQueryKeys } from '../api/buyer-messages.query-keys';
import type { BuyerReplyResponse, OpenedBuyerThread, OrderEmail } from '../api/buyer-messages.types';

export function useReplyToBuyerMutation(
  threadId: string,
  internalOrderId: string | null
): UseMutationResult<BuyerReplyResponse, Error, { text: string; files: File[] }> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => api.buyerMessages.reply(threadId, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buyerMessagesQueryKeys.thread(threadId) });
      await queryClient.invalidateQueries({ queryKey: buyerMessagesQueryKeys.inboxRoot() });
      if (internalOrderId) {
        await queryClient.invalidateQueries({
          queryKey: buyerMessagesQueryKeys.orderContact(internalOrderId),
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useMarkBuyerThreadReadMutation(
  threadId: string,
  internalOrderId: string | null
): UseMutationResult<void, Error, void> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.buyerMessages.markThreadRead(threadId),
    onSuccess: async () => {
      // Patched, not refetched: reading a thread again costs a channel request.
      queryClient.setQueryData<OpenedBuyerThread>(
        buyerMessagesQueryKeys.thread(threadId),
        (opened) => opened && { ...opened, record: { ...opened.record, unread: false } }
      );
      await queryClient.invalidateQueries({ queryKey: buyerMessagesQueryKeys.inboxRoot() });
      if (internalOrderId) {
        await queryClient.invalidateQueries({
          queryKey: buyerMessagesQueryKeys.orderContact(internalOrderId),
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useSendOrderMessageTypeMutation(internalOrderId: string): UseMutationResult<
  void,
  Error,
  {
    typeId: string;
    text: string | null;
    files: File[];
    coverage: { startDate: string; endDate: string } | null;
  }
> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => api.buyerMessages.sendMessageType(internalOrderId, input),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: buyerMessagesQueryKeys.orderContact(internalOrderId),
      }),
  });
}

export function useWriteCustomerNoteMutation(
  internalOrderId: string
): UseMutationResult<void, Error, string> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text) => api.buyerMessages.writeCustomerNote(internalOrderId, text),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: buyerMessagesQueryKeys.orderContact(internalOrderId),
      }),
  });
}

export function useSendOrderEmailMutation(
  internalOrderId: string
): UseMutationResult<OrderEmail, Error, { requestId: string; subject: string; text: string }> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => api.buyerMessages.sendEmail(internalOrderId, input),
    // A refused send is recorded too, so the list changes either way.
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: buyerMessagesQueryKeys.orderContact(internalOrderId),
      }),
  });
}

export function useCheckBuyerMessagesMutation(): UseMutationResult<void, Error, string> {
  const api = useApiClient();
  return useMutation({ mutationFn: (connectionId) => api.buyerMessages.checkNow(connectionId) });
}
