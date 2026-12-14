/**
 * Unmatched line badge (#4461)
 *
 * Under an order line in "Prices and tax": "Not matched" with a "Match product"
 * action for a line that waits for a catalogue product, or a neutral "No
 * catalogue product" once it was processed without one.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { StatusBadge } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import { usePermission } from '../../../shared/auth/use-permission';

export interface UnmatchedLineBadgeProps {
  state: 'open' | 'accepted';
  onMatch: () => void;
}

export function UnmatchedLineBadge({ state, onMatch }: UnmatchedLineBadgeProps): ReactElement {
  const copy = useMessages('orders').unmatched;
  const canWrite = usePermission('orders:write');
  if (state === 'accepted') {
    return (
      <span className="unmatched-line">
        <StatusBadge tone="neutral" withDot>
          {copy.lineBadgeAccepted}
        </StatusBadge>
      </span>
    );
  }
  return (
    <span className="unmatched-line" data-testid="unmatched-line-badge">
      <StatusBadge tone="warning" withDot>
        {copy.lineBadge}
      </StatusBadge>
      {canWrite ? (
        <button type="button" className="unmatched-line__action" onClick={onMatch}>
          {copy.lineMatch}
        </button>
      ) : null}
    </span>
  );
}
