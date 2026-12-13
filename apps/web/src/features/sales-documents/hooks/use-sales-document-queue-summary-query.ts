/**
 * useSalesDocumentQueueSummaryQuery (#4552)
 *
 * Documents waiting for a batch run across every connection - the Start
 * page's "documents to issue" figure.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { salesDocumentBatchQueryKeys } from '../api/sales-document-batch.query-keys';
import type { SalesDocumentQueueSummary } from '../api/sales-document-batch.types';

export function useSalesDocumentQueueSummaryQuery(): UseQueryResult<SalesDocumentQueueSummary> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: salesDocumentBatchQueryKeys.queueSummary(),
    queryFn: () => apiClient.salesDocumentBatch.getQueueSummary(),
  });
}
