import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../../connections';
import { ApiError } from '../../../shared/api/api-error';
import { getMessages } from '../../../shared/i18n';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { AddBuyerBlocklistEntryDialog } from './add-buyer-blocklist-entry-dialog';

const copy = getMessages('buyer-blocklist').add;

function renderDialog(findBuyerAccount = vi.fn()) {
  const add = vi.fn();
  renderWithProviders(<AddBuyerBlocklistEntryDialog hashOnly={false} onClose={vi.fn()} />, {
    apiClient: createMockApiClient({
      buyerBlocklist: { add, findBuyerAccount },
      connections: {
        getById: vi.fn().mockResolvedValue({ id: 'conn_1', name: 'Allegro Main' } as Connection),
      },
    }),
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return { add, findBuyerAccount };
}

/** Picks "buyer account", types an order number and leaves the field. */
async function lookUp(orderNumber: string): Promise<HTMLElement> {
  await userEvent.selectOptions(await screen.findByLabelText(copy.typeLabel), 'buyer-account');
  const input = screen.getByLabelText(copy.valueLabels['buyer-account']);
  await userEvent.type(input, orderNumber);
  await userEvent.tab();
  return input;
}

afterEach(cleanup);

describe('AddBuyerBlocklistEntryDialog (#3599)', () => {
  it('should show the account once the order number is left', async () => {
    const { findBuyerAccount } = renderDialog(
      vi.fn().mockResolvedValue({ connectionId: 'conn_1', account: 'jan_k' }),
    );
    await lookUp('1001');
    expect(await screen.findByText('Account jan_k, Allegro Main')).toBeInTheDocument();
    expect(findBuyerAccount).toHaveBeenCalledTimes(1);
    expect(findBuyerAccount).toHaveBeenCalledWith('1001');
  });

  it('should say the account was found when its name is not stored', async () => {
    renderDialog(vi.fn().mockResolvedValue({ connectionId: 'conn_1', account: null }));
    await lookUp('1001');
    expect(await screen.findByText('Account found, Allegro Main')).toBeInTheDocument();
  });

  it('should tie a failed lookup to the field', async () => {
    renderDialog(
      vi.fn().mockRejectedValue(
        new ApiError('ambiguous', 409, {
          code: 'BUYER_BLOCKLIST_ORDER_AMBIGUOUS',
          params: { orderNumber: '1001' },
        }),
      ),
    );
    const input = await lookUp('1001');
    await waitFor(() => {
      expect(input).toBeInvalid();
    });
    expect(input).toHaveAccessibleDescription(/More than one shop has an order number 1001/);
  });

  it.each([
    ['email', 'nope', copy.validation.emailInvalid],
    ['phone', '123', copy.validation.phoneTooShort],
    ['tax-id', '', copy.validation.valueRequired],
  ] as const)('should refuse a bad %s and send nothing', async (type, value, message) => {
    const { add } = renderDialog();
    await userEvent.selectOptions(await screen.findByLabelText(copy.typeLabel), type);
    if (value) await userEvent.type(screen.getByLabelText(copy.valueLabels[type]), value);
    await userEvent.click(screen.getByRole('button', { name: copy.submit }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
  });
});
