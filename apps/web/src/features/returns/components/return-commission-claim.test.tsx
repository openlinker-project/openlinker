/**
 * Return commission claim (#4624 E2)
 *
 * @module apps/web/src/features/returns/components
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReturnCommissionClaim } from './return-commission-claim';
import type { ReturnDetail } from '../api/returns.types';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';

function detail(patch: Partial<ReturnDetail>, lines: Array<Record<string, unknown>>): ReturnDetail {
  return {
    id: 'ol_return_1',
    commissionClaimSupported: true,
    lines,
    ...patch,
  } as unknown as ReturnDetail;
}

describe('ReturnCommissionClaim', () => {
  it('should render nothing when the channel takes no claims', () => {
    renderWithProviders(
      <ReturnCommissionClaim canWrite detail={detail({ commissionClaimSupported: false }, [])} />
    );
    expect(screen.queryByTestId('return-commission-claim')).not.toBeInTheDocument();
  });

  it('should file the open lines and show the channel refusal in its words', async () => {
    const apiClient = createMockApiClient();
    const claimCommission = vi.fn().mockResolvedValue({
      supported: true,
      lines: [
        {
          lineId: 'a',
          outcome: 'refused',
          claimId: null,
          status: null,
          message: 'Deadline passed',
        },
      ],
    });
    apiClient.returns.claimCommission = claimCommission;
    renderWithProviders(
      <ReturnCommissionClaim
        canWrite
        detail={detail({}, [{ id: 'a', name: 'Mug', resolvedOrderLineId: 'li-1' }])}
      />,
      { apiClient }
    );

    fireEvent.click(screen.getByRole('button', { name: 'Claim the commission back' }));

    await waitFor(() => expect(claimCommission).toHaveBeenCalledWith('ol_return_1'));
    expect(
      (await screen.findAllByText(/refused the commission claim: Deadline passed/)).length
    ).toBeGreaterThan(0);
  });

  it('should show a filed claim with its status and offer nothing more to file', () => {
    renderWithProviders(
      <ReturnCommissionClaim
        canWrite
        detail={detail({}, [
          {
            id: 'a',
            name: 'Mug',
            resolvedOrderLineId: 'li-1',
            commissionClaimedAt: '2026-12-21T10:00:00Z',
            commissionClaimStatus: 'IN_PROGRESS',
          },
        ])}
      />
    );
    expect(screen.getByText(/Mug: commission claim filed .*IN_PROGRESS/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
