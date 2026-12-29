import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { makeReturnDetail } from '../testing/return-detail.fixtures';
import { ReturnDeclineAction } from './return-decline-action';

afterEach(cleanup);

function setup(
  decline = vi
    .fn()
    .mockResolvedValue({
      outcome: 'decline-sent',
      changeId: 'c',
      declinedAt: null,
      refusalReason: null,
    })
) {
  const detail = makeReturnDetail({ declineAvailability: { supported: true, reason: null } });
  renderWithProviders(
    <ReturnDeclineAction
      detail={detail}
      writeAccess={{ canWrite: true, demoReadOnly: false, visible: true }}
      placement="header"
      hideTrigger
      mode="resolve"
      summary="Return #A-1, Allegro"
      open
      onOpenChange={vi.fn()}
    />,
    { apiClient: createMockApiClient({ returns: { decline } }) }
  );
  return { decline, id: detail.id };
}

describe('ReturnDeclineAction in resolve mode (#4624)', () => {
  it('should send the remedy and put the tracking number into the comment', async () => {
    const { decline, id } = setup();
    expect(
      screen.getByText('Return #A-1, Allegro. No money will be refunded.')
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Tracking number'), '6325 0012');
    await userEvent.type(screen.getByLabelText('Message to the buyer'), 'We sent size L.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(decline).toHaveBeenCalledWith(id, {
        reason: 'replacement_sent',
        comment: 'We sent size L. Tracking number: 6325 0012.',
      });
    });
  });

  it('should ask for no tracking number for a repair', async () => {
    setup();
    await userEvent.click(screen.getByLabelText('I repaired the item'));
    expect(screen.queryByLabelText('Tracking number')).toBeNull();
  });
});
