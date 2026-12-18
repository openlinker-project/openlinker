import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { PackingStepsSection } from './packing-steps-section';

function mount(steps: { text: string }[] = [], canWrite = true) {
  const getPackingSteps = vi.fn().mockResolvedValue({ steps });
  const setPackingSteps = vi.fn().mockImplementation((_p: string, saved: { text: string }[]) =>
    Promise.resolve({ steps: saved })
  );
  renderWithProviders(<PackingStepsSection productId="p1" canWrite={canWrite} />, {
    apiClient: createMockApiClient({ products: { getPackingSteps, setPackingSteps } }),
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return { setPackingSteps };
}

describe('PackingStepsSection (#4363)', () => {
  it('should say a product with no steps has none', async () => {
    mount();

    expect(await screen.findByText(/no packing steps/i)).toBeInTheDocument();
  });

  it('should add a step and save the list', async () => {
    const { setPackingSteps } = mount();
    await screen.findByText(/no packing steps/i);

    await userEvent.click(screen.getByRole('button', { name: /Add step/i }));
    await userEvent.type(screen.getByRole('textbox', { name: /Step 1/i }), 'Wrap it');
    await userEvent.click(screen.getByRole('button', { name: /Save steps/i }));

    await waitFor(() => {
      expect(setPackingSteps).toHaveBeenCalledWith('p1', [{ text: 'Wrap it' }], undefined);
    });
  });

  it('should refuse an empty step with a message and save nothing', async () => {
    const { setPackingSteps } = mount();
    await screen.findByText(/no packing steps/i);

    await userEvent.click(screen.getByRole('button', { name: /Add step/i }));
    await userEvent.click(screen.getByRole('button', { name: /Save steps/i }));

    expect(await screen.findByText(/Write the step or remove it/i)).toBeInTheDocument();
    expect(setPackingSteps).not.toHaveBeenCalled();
  });

  it('should reorder a step', async () => {
    const { setPackingSteps } = mount([{ text: 'A' }, { text: 'B' }]);
    await screen.findByDisplayValue('A');

    await userEvent.click(screen.getAllByRole('button', { name: /Move up/i })[1]);
    await userEvent.click(screen.getByRole('button', { name: /Save steps/i }));

    await waitFor(() => {
      expect(setPackingSteps).toHaveBeenCalledWith('p1', [{ text: 'B' }, { text: 'A' }], undefined);
    });
  });

  it('should offer no editing controls without write access', async () => {
    mount([{ text: 'A' }], false);
    await screen.findByDisplayValue('A');

    expect(screen.queryByRole('button', { name: /Add step/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Save steps/i })).toBeNull();
  });
});
