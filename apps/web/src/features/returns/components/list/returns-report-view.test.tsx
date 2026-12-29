import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import { ReturnsReportView } from './returns-report-view';

const copy = getMessages('returns').rmaReport;

afterEach(cleanup);

describe('ReturnsReportView (#4624 E7)', () => {
  it('should show the reasons, the most returned products and the times, and switch to 90 days', async () => {
    const report = vi.fn().mockResolvedValue({
      days: 30,
      returnCount: 4,
      units: 10,
      returnRate: 1.9,
      byReason: [{ reason: 'defective', units: 4, share: 40 }],
      topProducts: [{ productId: 'p1', name: 'Kubek emaliowany', imageUrl: null, units: 4, returnRate: 8, reason: 'defective' }],
      openToReceiveHours: 33.6,
      receiveToRefundHours: null,
    });
    renderWithProviders(<ReturnsReportView />, { apiClient: createMockApiClient({ returns: { report } }) });

    expect(await screen.findByText('Kubek emaliowany')).toBeInTheDocument();
    expect(screen.getByText(/1[.,]4/)).toBeInTheDocument();
    expect(screen.getByText(copy.noData)).toBeInTheDocument();
    expect(screen.getByText(/40%/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: copy.days90 }));
    await waitFor(() => expect(report).toHaveBeenLastCalledWith(90));
  });
});
