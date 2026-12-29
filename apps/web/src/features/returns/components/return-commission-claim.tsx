/**
 * Return commission claim (#4624 E2)
 *
 * The seller's claim for the marketplace commission of returned items (Allegro
 * refund claims). Rendered only when the channel takes claims. Shows what was
 * filed, with the channel's status verbatim, and offers to file the lines not
 * claimed yet. Separate from the buyer refund: it moves no buyer money.
 *
 * @module apps/web/src/features/returns/components
 */
import type { ReactElement } from 'react';
import { Button } from '@openlinker/ui';

import { interpolate, useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { formatAbsoluteDate } from '../../../shared/format/format-date';
import { useClaimCommissionMutation } from '../hooks/use-return-custody-mutations';
import type { CommissionClaimResult, ReturnDetail } from '../api/returns.types';

interface ReturnCommissionClaimProps {
  detail: ReturnDetail;
  canWrite: boolean;
}

const dateOf = (iso: string): string => (iso === '' ? '' : formatAbsoluteDate(iso));

export function ReturnCommissionClaim({
  detail,
  canWrite,
}: ReturnCommissionClaimProps): ReactElement | null {
  const copy = useMessages('returns').money.commission;
  const { showToast } = useToast();
  const claim = useClaimCommissionMutation(detail.id);
  if (detail.commissionClaimSupported !== true) {
    return null;
  }
  const claimable = detail.lines.filter((line) => line.resolvedOrderLineId !== null);
  const claimed = claimable.filter((line) => line.commissionClaimedAt);
  const open = claimable.length - claimed.length;

  const report = (result: CommissionClaimResult): void => {
    const refused = result.lines.find((line) => line.outcome === 'refused');
    const unknown = result.lines.some((line) => line.outcome === 'unknown');
    const done = result.lines.some(
      (line) => line.outcome === 'filed' || line.outcome === 'already-claimed'
    );
    if (refused) {
      showToast({
        tone: 'error',
        description: interpolate(copy.refused, { message: refused.message ?? '' }),
      });
    } else if (unknown) {
      showToast({ tone: 'warning', description: copy.unknown });
    } else if (done) {
      showToast({ tone: 'success', description: copy.filed });
    } else {
      showToast({ tone: 'warning', description: copy.nothing });
    }
  };

  return (
    <div className="returns-commission-claim" data-testid="return-commission-claim">
      {claimed.map((line) => (
        <p className="text-muted" key={line.id}>
          {line.commissionClaimStatus
            ? interpolate(copy.claimedStatus, {
                name: line.name ?? line.sku ?? '',
                date: dateOf(line.commissionClaimedAt ?? ''),
                status: line.commissionClaimStatus,
              })
            : interpolate(copy.claimed, {
                name: line.name ?? line.sku ?? '',
                date: dateOf(line.commissionClaimedAt ?? ''),
              })}
        </p>
      ))}
      {claimable.length === 0 ? <p className="text-muted">{copy.noOrderLine}</p> : null}
      {canWrite && open > 0 ? (
        <Button
          tone="secondary"
          disabled={claim.isPending}
          onClick={() =>
            claim.mutate(undefined, {
              onSuccess: report,
              onError: (error) =>
                showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
            })
          }
        >
          {claim.isPending ? copy.pending : copy.action}
        </Button>
      ) : null}
    </div>
  );
}
