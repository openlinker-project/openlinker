/**
 * useSalesDocumentRuleDryRunQuery (#4437)
 *
 * "What would this order get?" for a never-saved candidate rule and one sample order: the server
 * traces the sample under the saved rules plus the candidate, and persists nothing. Debounced like
 * the overlap check, so typing an amount does not fire a request per keystroke.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useMemo } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';
import type {
  DryRunSalesDocumentRuleInput,
  SalesDocumentDryRunResult,
} from '../api/sales-document-rules.types';
import { OVERLAP_DEBOUNCE_MS } from './use-sales-document-rule-overlap-query';

export interface SalesDocumentRuleDryRunResult {
  query: UseQueryResult<SalesDocumentDryRunResult>;
  /** The answer on screen is about an input the operator has already left. */
  settling: boolean;
}

export function useSalesDocumentRuleDryRunQuery(
  input: DryRunSalesDocumentRuleInput,
  enabled: boolean
): SalesDocumentRuleDryRunResult {
  const apiClient = useApiClient();
  // Debounced as a serialisation: the input object is rebuilt on every render.
  const key = JSON.stringify(input);
  const settledKey = useDebouncedValue(key, OVERLAP_DEBOUNCE_MS);
  const settled = useMemo(
    () => JSON.parse(settledKey) as DryRunSalesDocumentRuleInput,
    [settledKey]
  );
  const query = useQuery({
    queryKey: salesDocumentRulesQueryKeys.dryRun(settled),
    queryFn: () => apiClient.salesDocumentRules.dryRunRule(settled),
    enabled,
    placeholderData: (previous) => previous,
  });
  return { query, settling: key !== settledKey };
}
