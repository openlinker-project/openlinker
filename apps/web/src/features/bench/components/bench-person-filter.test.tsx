/**
 * Person filter (#4346)
 *
 * @module apps/web/src/features/bench/components
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { BenchPersonFilter } from './bench-person-filter';

function mount(onChange = vi.fn(), value: string | null = null) {
  const apiClient = createMockApiClient({
    users: {
      listPackers: vi.fn().mockResolvedValue({
        packers: [
          { id: 'u1', username: 'Kasia M', online: true, stationLabel: null },
          { id: 'u2', username: 'Piotr W', online: false, stationLabel: null },
        ],
      }),
    },
  });
  renderWithProviders(
    <BenchPersonFilter value={value} onChange={onChange} counts={{ u1: 2, u2: 1 }} />,
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() }
  );
  return onChange;
}

describe('BenchPersonFilter (#4346)', () => {
  it('should list everyone and each person with their assigned count', async () => {
    mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: /All packers/ }));

    expect(await screen.findByRole('option', { name: /Kasia M/ })).toHaveTextContent('2');
    expect(screen.getByRole('option', { name: /All packers/ })).toHaveTextContent('3');
  });

  it('should pick a person with the keyboard (arrows, Enter)', async () => {
    const onChange = mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: /All packers/ }));
    await screen.findByRole('option', { name: /Kasia M/ });
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(onChange).toHaveBeenCalledWith('u2');
  });

  it('should narrow the list by search and say when nobody matches', async () => {
    mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: /All packers/ }));
    await user.type(await screen.findByLabelText('Search packers'), 'zzz');

    expect(screen.getByText('Nobody matches.')).toBeInTheDocument();
  });

  it('should clear the chosen person', async () => {
    const onChange = mount(vi.fn(), 'u1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Show everyone' }));

    expect(onChange).toHaveBeenCalledWith(null);
  });
});
