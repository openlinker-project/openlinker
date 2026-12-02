/**
 * The "this step spends money" mark
 *
 * A warning icon that explains itself on hover, focus or tap, instead of a text
 * chip that said the same three words everywhere and never why. Reuses the
 * shared `WarningPopoverTooltip`; only the per-action sentence is local.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { WarningPopoverTooltip } from '../../../shared/ui/warning-popover-tooltip';

export interface AutomationMoneyWarningProps {
  /** The irreversible action the mark is about. */
  action: string;
}

export function AutomationMoneyWarning({ action }: AutomationMoneyWarningProps): ReactElement {
  const copy = useMessages('automation').money;
  const explanations: Record<string, string> = {
    'dispatch-shipment': copy['dispatch-shipment'],
    'issue-sales-document': copy['issue-sales-document'],
  };
  return (
    <WarningPopoverTooltip label={copy.label} title={copy.title} width={300} align="end">
      <p className="auto-money-tip">{explanations[action] ?? copy.other}</p>
    </WarningPopoverTooltip>
  );
}
