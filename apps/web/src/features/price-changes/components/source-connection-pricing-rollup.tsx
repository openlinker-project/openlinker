/**
 * SourceConnectionPricingRollup (#3150, redesigned in #3152, ADR-072)
 *
 * A shop's prices seen from the shop's side: how each channel it feeds prices
 * them. Read-only; a row opens the channel's own rules, on this shop's entry.
 *
 * The backend lists a channel only once it has its own rule for this shop or a
 * change waiting, so an empty answer must not claim that no channel uses it.
 *
 * @module apps/web/src/features/price-changes/components
 */
import type { ReactElement } from 'react';
import { EmptyState, ErrorState, LoadingState } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { useConnectionAsSourceQuery } from '../hooks/use-connection-as-source-query';
import { ruleLabelFor, syncModeLabelFor, toRuleSummary } from '../lib/price-rule-labels';
import { PriceRuleList } from './price-rule-list';

export interface SourceConnectionPricingRollupProps {
  connectionId: string;
}

export function SourceConnectionPricingRollup({
  connectionId,
}: SourceConnectionPricingRollupProps): ReactElement {
  const query = useConnectionAsSourceQuery(connectionId);
  const copy = useMessages('price-changes').sourceConnectionPricingRollup;

  if (query.isLoading) {
    return <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />;
  }
  if (query.error) {
    return <ErrorState title={copy.errorTitle} message={describeApiError(query.error, 'price-changes')} />;
  }
  const entries = query.data ?? [];
  return (
    <div className="prices prices--form" id="source-page-list">
      {entries.length === 0 ? (
        <EmptyState title={copy.empty.title} message={copy.empty.message} />
      ) : (
        <div className="prices-card">
          <PriceRuleList
            rows={entries.map((entry) => ({
              id: entry.destinationConnectionId,
              name: entry.destinationLabel,
              to: `/connections/${entry.destinationConnectionId}/pricing-sync?source=${connectionId}`,
              rule: ruleLabelFor(toRuleSummary(entry.effectiveRuleSummary)),
              mode: syncModeLabelFor(entry.effectiveMode),
            }))}
          />
        </div>
      )}
    </div>
  );
}
