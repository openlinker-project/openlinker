import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { formatPlural, getMessages, interpolate } from '../../../../shared/i18n';
import { ApiError } from '../../../../shared/api/api-error';
import { formatDayMonth } from '../../../../shared/format/format-date';
import type { ReturnComplaint } from '../../api/returns.types';
import { makeReturnDetail } from '../../testing/return-detail.fixtures';
import { ReturnComplaintCard } from './return-complaint-card';

const copy = getMessages('returns').complaint;

const OPEN: ReturnComplaint = {
  deadlineAt: '2027-01-04T22:59:59.000Z',
  deadlineEffect: 'deemed-accepted',
  customerWants: 'repair',
  itemReturn: null,
  itemReturnAt: null,
  decision: null,
  decisionAt: null,
  decisionMessage: null,
};

function render(
  complaint: ReturnComplaint,
  origin: 'source_ingested' | 'operator_authored',
  returns = {},
  props: { channel?: string; decisionPaysBuyer?: boolean } = {}
): void {
  const apiClient = createMockApiClient({ returns });
  renderWithProviders(
    <ReturnComplaintCard
      detail={makeReturnDetail({ kind: 'complaint', complaint, origin })}
      view={null}
      channel="Allegro"
      currency="PLN"
      canWrite
      now={new Date('2026-12-26T10:00:00.000Z')}
      {...props}
    />,
    { apiClient }
  );
}

afterEach(cleanup);

describe('ReturnComplaintCard (#4624 E4)', () => {
  it('should ask a channel complaint whether the item comes back, and send the matching answer', async () => {
    const answerComplaintItemReturn = vi.fn().mockResolvedValue(undefined);
    render(OPEN, 'source_ingested', { answerComplaintItemReturn });
    expect(screen.getByRole('heading', { name: copy.itemReturnTitle })).toBeInTheDocument();
    expect(
      screen.getByText(
        formatPlural(10, copy.due, 'en', {
          date: formatDayMonth('2027-01-04T22:59:59.000Z'),
          days: 10,
        })
      )
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('radio', { name: new RegExp(copy.itemReturn.not_required.label) })
    );
    await userEvent.click(screen.getByRole('button', { name: copy.sendToBuyer }));
    await waitFor(() =>
      expect(answerComplaintItemReturn).toHaveBeenCalledWith(expect.any(String), {
        itemReturn: 'not_required',
        message: copy.itemReturn.not_required.message,
      })
    );
  });

  it('should go straight to the decision on an operator complaint, and need an amount for a partial refund', async () => {
    const decideComplaint = vi.fn().mockResolvedValue(undefined);
    render(OPEN, 'operator_authored', { decideComplaint });
    expect(screen.getByRole('heading', { name: copy.decisionTitle })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: copy.decisions.partial_refund.label }));
    await userEvent.type(
      screen.getByRole('textbox', { name: copy.messageLabel }),
      'Zwracamy 20 zł'
    );
    const send = screen.getByRole('button', { name: copy.sendDecision });
    expect(send).toBeDisabled();
    await userEvent.type(
      screen.getByRole('textbox', { name: interpolate(copy.partialAmount, { currency: 'PLN' }) }),
      '20,50'
    );
    await userEvent.click(send);
    await waitFor(() =>
      expect(decideComplaint).toHaveBeenCalledWith(expect.any(String), {
        decision: 'partial_refund',
        message: 'Zwracamy 20 zł',
        partialRefundAmount: '20.50',
        partialRefundCurrency: 'PLN',
      })
    );
  });

  it("should show the channel's own words when it refuses the decision", async () => {
    const decideComplaint = vi
      .fn()
      .mockRejectedValue(
        new ApiError('x', 422, {
          code: 'RETURN_COMPLAINT_REFUSED',
          providerMessage: 'Termin minął',
        })
      );
    render(
      { ...OPEN, itemReturn: 'not_required', itemReturnAt: '2026-12-21T10:00:00.000Z' },
      'source_ingested',
      { decideComplaint }
    );
    await userEvent.click(screen.getByRole('radio', { name: copy.decisions.repair.label }));
    await userEvent.type(screen.getByRole('textbox', { name: copy.messageLabel }), 'Naprawimy');
    await userEvent.click(screen.getByRole('button', { name: copy.sendDecision }));
    expect(await screen.findByText('Termin minął')).toBeInTheDocument();
  });

  it('should show the decision once it is made', () => {
    render(
      {
        ...OPEN,
        decision: 'repair',
        decisionAt: '2026-12-22T10:00:00.000Z',
        decisionMessage: 'Naprawimy',
      },
      'source_ingested'
    );
    expect(
      screen.getByRole('heading', {
        name: interpolate(copy.decided.title, { decision: copy.decisions.repair.label }),
      })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.sendDecision })).not.toBeInTheDocument();
  });

  describe('a claim from InPost (#4695)', () => {
    const CLAIM = { ...OPEN, customerWants: 'refund', asksItemReturn: false };
    const INPOST = { channel: 'InPost', decisionPaysBuyer: true };

    it('should go to the decision and say that a refund pays the buyer', async () => {
      render(CLAIM, 'source_ingested', {}, INPOST);
      expect(screen.queryByRole('heading', { name: copy.itemReturnTitle })).not.toBeInTheDocument();
      const warning = interpolate(copy.paysNow, { channel: 'InPost' });
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('radio', { name: copy.decisions.refund.label }));
      expect(screen.getByText(warning)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('radio', { name: copy.decisions.repair.label }));
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    });

    it('should ask for a reason of InPost before it rejects', async () => {
      const decideComplaint = vi.fn().mockResolvedValue(undefined);
      const complaintRejectChoices = vi
        .fn()
        .mockResolvedValue([{ code: 'NO_DEFECT', label: 'Brak wady' }]);
      render(CLAIM, 'source_ingested', { decideComplaint, complaintRejectChoices }, INPOST);
      expect(complaintRejectChoices).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('radio', { name: copy.decisions.reject.label }));
      const reason = await screen.findByRole('combobox', {
        name: interpolate(copy.rejectReason, { channel: 'InPost' }),
      });
      await userEvent.type(screen.getByRole('textbox', { name: copy.messageLabel }), 'Brak wady');
      const send = screen.getByRole('button', { name: copy.sendDecision });
      expect(send).toBeDisabled();
      await userEvent.selectOptions(reason, 'NO_DEFECT');
      await userEvent.click(send);
      await waitFor(() =>
        expect(decideComplaint).toHaveBeenCalledWith(expect.any(String), {
          decision: 'reject',
          message: 'Brak wady',
          rejectReason: 'NO_DEFECT',
        })
      );
    });
  });

  it('should ask for no reason when the channel offers none', async () => {
    const complaintRejectChoices = vi.fn().mockResolvedValue([]);
    render({ ...OPEN, itemReturn: 'not_required' }, 'source_ingested', { complaintRejectChoices });
    await userEvent.click(screen.getByRole('radio', { name: copy.decisions.reject.label }));
    await userEvent.type(screen.getByRole('textbox', { name: copy.messageLabel }), 'Nie');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: copy.sendDecision })).toBeEnabled()
    );
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
