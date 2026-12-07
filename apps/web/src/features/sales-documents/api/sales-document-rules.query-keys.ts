/**
 * Sales-Document Rules — query key factory (#2170)
 *
 * @module apps/web/src/features/sales-documents/api
 */
import type {
  PreviewSalesDocumentRuleInput,
  PreviewSalesDocumentRuleSetInput,
  SalesDocumentOrderCheckParams,
} from './sales-document-channel.types';
import type {
  CheckSalesDocumentRuleOverlapInput,
  DryRunSalesDocumentRuleInput,
} from './sales-document-rules.types';

export const salesDocumentRulesQueryKeys = {
  all: ['sales-document-rules'] as const,
  rules: (country: string) => ['sales-document-rules', 'rules', country] as const,
  countryDefaults: (country: string) =>
    ['sales-document-rules', 'country-defaults', country] as const,
  thresholds: () => ['sales-document-rules', 'thresholds'] as const,
  template: (country: string) => ['sales-document-rules', 'template', country] as const,
  countries: () => ['sales-document-rules', 'countries'] as const,
  markets: () => ['sales-document-rules', 'markets'] as const,
  issueModes: () => ['sales-document-rules', 'issue-modes'] as const,
  /**
   * The draft IS the key (#3190), passed as an OBJECT rather than a
   * `JSON.stringify`: TanStack's own `hashKey` serialises a key
   * deterministically with sorted object keys, whereas `JSON.stringify` is
   * insertion-order sensitive - so two identical drafts assembled in a
   * different field order would otherwise mint two cache entries and two
   * backend reads. Minted here rather than inline so `invalidateQueries({
   * queryKey: all })` reaches it by construction instead of by prefix
   * coincidence.
   */
  overlapCheck: (draft: CheckSalesDocumentRuleOverlapInput) =>
    ['sales-document-rules', 'overlap-check', draft] as const,
  /** #4437 S3 - keyed on the draft object for the same reason as `overlapCheck`. */
  rulePreview: (draft: PreviewSalesDocumentRuleInput) =>
    ['sales-document-rules', 'rule-preview', draft] as const,
  /** #4507 - a candidate rule set and last row; keyed on the input object. */
  ruleSetPreview: (input: PreviewSalesDocumentRuleSetInput) =>
    ['sales-document-rules', 'rule-set-preview', input] as const,
  /** #4437 - a sample order traced under a candidate rule; keyed on the input object. */
  dryRun: (input: DryRunSalesDocumentRuleInput) =>
    ['sales-document-rules', 'dry-run', input] as const,
  /** #4437 S4 - under `all` so a rule save also refreshes the order check. */
  orderCheck: (params: SalesDocumentOrderCheckParams) =>
    ['sales-document-rules', 'order-check', params] as const,
};
