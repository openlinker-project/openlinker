/**
 * PricingRulesPickerDialog (#3150, redesigned in #3152, ADR-072)
 *
 * Every channel with its price rule; a row opens that channel's rules. The
 * reads run only while the dialog is open (one request per channel, #3167).
 *
 * @module apps/web/src/features/price-changes/components
 */
import type { ReactElement } from 'react';
import { Button, EmptyState } from '@openlinker/ui';
import { PriceSheet } from '../../../shared/ui/price-screen';
import { useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import { useDestinationPricingSyncSummaries } from '../hooks/use-destination-pricing-sync-summaries';
import { ruleLabelFor, syncModeLabelFor, toRuleSummary } from '../lib/price-rule-labels';
import { PriceRuleList } from './price-rule-list';

export interface PricingRulesPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  destinationConnections: readonly Connection[];
}

export function PricingRulesPickerDialog({
  open,
  onOpenChange,
  destinationConnections,
}: PricingRulesPickerDialogProps): ReactElement {
  const copy = useMessages('price-changes').pricingRulesPickerDialog;
  const summaries = useDestinationPricingSyncSummaries(
    destinationConnections.map((c) => c.id),
    { enabled: open }
  );

  return (
    <PriceSheet
      open={open}
      onOpenChange={onOpenChange}
      data-testid="dialog-picker"
      title={copy.title}
      footer={
        <Button tone="secondary" id="dialog-picker-cancel" onClick={() => onOpenChange(false)}>
          {copy.close}
        </Button>
      }
    >
      {destinationConnections.length === 0 ? (
        <EmptyState title={copy.empty.title} message={copy.empty.message} />
      ) : (
        <PriceRuleList
          onNavigate={() => onOpenChange(false)}
          rows={destinationConnections.map((connection, index) => {
            const summary = summaries[index];
            const setting = summary?.data?.default;
            return {
              id: connection.id,
              name: connection.name,
              to: `/connections/${connection.id}/pricing-sync`,
              // A failed read is said, never shown as "loading" for ever (#3167).
              rule: setting
                ? ruleLabelFor(toRuleSummary(setting.rule))
                : summary?.status === 'error'
                  ? copy.loadError
                  : copy.loading,
              mode: setting ? syncModeLabelFor(setting.mode) : undefined,
            };
          })}
        />
      )}
    </PriceSheet>
  );
}
