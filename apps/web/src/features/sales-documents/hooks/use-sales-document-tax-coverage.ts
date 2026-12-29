/**
 * useSalesDocumentTaxCoverage (#4437, round 11)
 *
 * How many orders of a country (and of each of its first channels) carried no tax number at all,
 * read from the order check's tax filter: a rule on "numer podatkowy" matches neither "podany" nor
 * "niepodany" for those, so the composer says how many there are, and a channel whose every order
 * lacked one is marked in the channel picker. Counts cover the order check's window.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQueries } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { SalesDocumentOrderCheckParams } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

/** Channels counted one by one; past this the picker marks none and the notice counts the country. */
export const TAX_COVERAGE_MAX_CHANNELS = 12;

export interface TaxCoverageCount {
  total: number;
  unknown: number;
}

export interface SalesDocumentTaxCoverage {
  country: TaxCoverageCount | undefined;
  /** Per channel id; only for the first channels, see `TAX_COVERAGE_MAX_CHANNELS`. */
  channels: ReadonlyMap<string, TaxCoverageCount>;
}

export function useSalesDocumentTaxCoverage(
  country: string,
  channelIds: readonly string[],
  enabled: boolean
): SalesDocumentTaxCoverage {
  const apiClient = useApiClient();
  const counted = channelIds.length <= TAX_COVERAGE_MAX_CHANNELS ? channelIds : [];
  const scopes: (string | undefined)[] = [undefined, ...counted];
  const paramsOf = (connectionId: string | undefined, unknown: boolean): SalesDocumentOrderCheckParams => ({
    country,
    tab: 'waiting',
    ...(connectionId ? { connectionId } : {}),
    ...(unknown ? { tax: 'unknown' as const } : {}),
  });
  const results = useQueries({
    queries: scopes.flatMap((id) =>
      [false, true].map((unknown) => {
        const params = paramsOf(id, unknown);
        return {
          queryKey: salesDocumentRulesQueryKeys.orderCheck(params),
          queryFn: () => apiClient.salesDocumentRules.orderCheck(params),
          enabled,
        };
      })
    ),
  });
  const countAt = (i: number): TaxCoverageCount | undefined => {
    const all = results[i * 2]?.data?.summary;
    const unk = results[i * 2 + 1]?.data?.summary;
    // The summary counts over the filters with the tab ignored.
    return all && unk ? { total: all.waiting + all.issued, unknown: unk.waiting + unk.issued } : undefined;
  };
  const channels = new Map<string, TaxCoverageCount>();
  counted.forEach((id, i) => {
    const c = countAt(i + 1);
    if (c) channels.set(id, c);
  });
  return { country: countAt(0), channels };
}

/** A channel that sent no tax number on any of its orders in the window. */
export function neverSendsTaxId(count: TaxCoverageCount | undefined): boolean {
  return !!count && count.total > 0 && count.unknown === count.total;
}
