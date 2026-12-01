/**
 * Carrier label rule (#4387, 4.2)
 *
 * The write goes through the wizard's mutation: read fresh, replace one key.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Connection } from '../../connections';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { LabelRule } from './label-rule';
import type { PackingRulesContext } from './packing-rules';

function connectionWith(config: Record<string, unknown>): Connection {
  return {
    id: 'c1',
    name: 'OMS',
    platformType: 'openlinker',
    status: 'active',
    config,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as unknown as Connection;
}

function setup(config: Record<string, unknown>, disabled = false) {
  const connection = connectionWith(config);
  const apiClient = createMockApiClient();
  (apiClient.connections.getById as ReturnType<typeof vi.fn>).mockResolvedValue(connection);
  const update = apiClient.connections.update as ReturnType<typeof vi.fn>;
  update.mockResolvedValue(connection);
  const onSaved = vi.fn();
  const context: PackingRulesContext = { connection, disabled, disabledTitle: undefined, onSaved };
  renderWithProviders(<LabelRule context={context} />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return { update, onSaved };
}

describe('LabelRule', () => {
  it('should select "office" and show no fields when autoDispatch is off or absent', () => {
    setup({});

    expect(screen.getByRole('radio', { name: /Generate by hand on the order/ })).toBeChecked();
    expect(screen.queryByText('Locker size')).not.toBeInTheDocument();
  });

  it('should write enabled=true with the saved fields and keep every other config key', async () => {
    const { update, onSaved } = setup({
      baseUrl: 'keep-me',
      autoDispatch: { enabled: false, parcelTemplate: 'medium', defaultWeightGrams: 900 },
    });

    fireEvent.click(screen.getByRole('radio', { name: /Generate as soon as the order is accepted/ }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith('c1', {
      config: {
        baseUrl: 'keep-me',
        autoDispatch: { enabled: true, parcelTemplate: 'medium', defaultWeightGrams: 900 },
      },
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('should write nothing and say what is missing when "accept" is chosen without a weight', () => {
    const { update } = setup({});

    fireEvent.click(screen.getByRole('radio', { name: /Generate as soon as the order is accepted/ }));

    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a unit weight');
    expect(screen.getByText('Locker size')).toBeInTheDocument();
  });

  it('should write enabled=false and keep size, weight and box when switched to the office', async () => {
    const { update } = setup({
      autoDispatch: { enabled: true, parcelTemplate: 'large', defaultWeightGrams: 500, lengthMm: 300, widthMm: 200, heightMm: 100 },
    });

    fireEvent.click(screen.getByRole('radio', { name: /Generate by hand on the order/ }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith('c1', {
      config: {
        autoDispatch: { enabled: false, parcelTemplate: 'large', defaultWeightGrams: 500, lengthMm: 300, widthMm: 200, heightMm: 100 },
      },
    });
  });

  it('should show a saved free-text carrier code as a read-only "Other" option', () => {
    setup({ autoDispatch: { enabled: true, parcelTemplate: 'XL-9', defaultWeightGrams: 500 } });

    expect(screen.getByRole('option', { name: 'Other: XL-9' })).toBeInTheDocument();
  });

  it('should refuse a partial box on blur and write nothing', async () => {
    const { update } = setup({ autoDispatch: { enabled: true, defaultWeightGrams: 500 } });

    const box = screen.getByLabelText('Box (cm)');
    fireEvent.change(box, { target: { value: '30 × 20' } });
    fireEvent.blur(box);

    expect(update).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('three numbers in cm');
  });

  it('should disable every card for a role without write access', () => {
    setup({}, true);

    expect(screen.getByRole('radio', { name: /Generate by hand on the order/ })).toBeDisabled();
  });
});
