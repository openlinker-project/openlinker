/**
 * useSalesDocumentOrderCheckQuery (#4437 S4)
 *
 * One page of the "check orders" list: real orders, what routing read from each, and the verdict.
 * The params come from the URL; the previous page stays on screen while a filter change loads, so
 * the list does not blink empty between two answers.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type {
  SalesDocumentOrderCheckPage,
  SalesDocumentOrderCheckParams,
} from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useSalesDocumentOrderCheckQuery(
  params: SalesDocumentOrderCheckParams,
  enabled = true
): UseQueryResult<SalesDocumentOrderCheckPage> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: salesDocumentRulesQueryKeys.orderCheck(params),
    queryFn: () => apiClient.salesDocumentRules.orderCheck(params),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * The order check as a growing list: "Show next" fetches the page after the last one, keyed by the
 * server's opaque cursor, and keeps the earlier pages on screen.
 */
export function useSalesDocumentOrderCheckPagesQuery(
  params: SalesDocumentOrderCheckParams
): UseInfiniteQueryResult<InfiniteData<SalesDocumentOrderCheckPage>> {
  const apiClient = useApiClient();
  return useInfiniteQuery({
    queryKey: [...salesDocumentRulesQueryKeys.orderCheck(params), 'pages'],
    queryFn: ({ pageParam }) =>
      apiClient.salesDocumentRules.orderCheck(pageParam ? { ...params, cursor: pageParam } : params),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
}
