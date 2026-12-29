/**
 * ClassifyPaymentPopover + useClassifyPayment tests (#3775)
 *
 * @module features/connections/components
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMockApiClient,
  findToastDescription,
  renderWithProviders,
} from '../../../test/test-utils';
import type { MappablePaymentMethod } from '../lib/payment-method-map';
import { ClassifyPaymentPopover } from './classify-payment-popover';

function renderPopover(current: MappablePaymentMethod | null): {
  setPaymentMethodMapEntry: ReturnType<typeof vi.fn>;
} {
  const setPaymentMethodMapEntry = vi
    .fn()
    .mockImplementation((_connectionId: string, input: { method: string | null }) =>
      Promise.resolve({ sourcePaymentMethod: '7', method: input.method, filledOrders: 4 }),
    );
  renderWithProviders(
    <ClassifyPaymentPopover
      connectionId="conn-shop"
      connectionName="Shop one"
      sourcePaymentMethod="7"
      name="Przelew na konto"
      current={current}
      waitingCount={4}
      trigger={<button type="button">Classify</button>}
    />,
    { apiClient: createMockApiClient({ connections: { setPaymentMethodMapEntry } }) },
  );
  return { setPaymentMethodMapEntry };
}

describe('ClassifyPaymentPopover', () => {
  afterEach(cleanup);

  it('should save the picked kind and say how many waiting orders it filled', async () => {
    const { setPaymentMethodMapEntry } = renderPopover(null);

    await userEvent.click(screen.getByRole('button', { name: 'Classify' }));
    expect(await screen.findByText('What does "Przelew na konto" from Shop one mean?')).toBeInTheDocument();
    expect(
      screen.getByText('We will remember this for every order from Shop one with this payment. 4 are waiting now.'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Bank transfer/ }));

    await waitFor(() => {
      expect(setPaymentMethodMapEntry).toHaveBeenCalledWith('conn-shop', {
        sourcePaymentMethod: '7',
        method: 'bank_transfer',
      });
    });
    expect(
      await findToastDescription('"Przelew na konto" from Shop one is now: Bank transfer. 4 waiting orders were updated.'),
    ).toBeInTheDocument();
  });

  it('should put the previous answer back on Undo', async () => {
    const { setPaymentMethodMapEntry } = renderPopover('online');

    await userEvent.click(screen.getByRole('button', { name: 'Classify' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Bank transfer/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(setPaymentMethodMapEntry).toHaveBeenCalledTimes(2);
    });
    expect(setPaymentMethodMapEntry).toHaveBeenLastCalledWith('conn-shop', {
      sourcePaymentMethod: '7',
      method: 'online',
    });
  });

  it('should remove the answer, and offer Undo to restore it', async () => {
    const { setPaymentMethodMapEntry } = renderPopover('online');

    await userEvent.click(screen.getByRole('button', { name: 'Classify' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove setting' }));

    await waitFor(() => {
      expect(setPaymentMethodMapEntry).toHaveBeenCalledWith('conn-shop', {
        sourcePaymentMethod: '7',
        method: null,
      });
    });
    expect(await findToastDescription('Removed the setting for "Przelew na konto" from Shop one.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(setPaymentMethodMapEntry).toHaveBeenLastCalledWith('conn-shop', {
        sourcePaymentMethod: '7',
        method: 'online',
      });
    });
  });

  it('should offer no Undo when the answer did not change', async () => {
    renderPopover('online');

    await userEvent.click(screen.getByRole('button', { name: 'Classify' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Online payment/ }));

    expect(
      await findToastDescription('"Przelew na konto" from Shop one is now: Online payment. 4 waiting orders were updated.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});
