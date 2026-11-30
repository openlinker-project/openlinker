import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchShelfRule } from '../lib/bench-shelf-rule';
import { BenchNotFound } from './bench-not-found';

function mount(rule: BenchShelfRule, disabled = false) {
  const onConfirm = vi.fn();
  renderWithProviders(
    <BenchNotFound
      rule={rule}
      orderReference="123456789"
      productName="Słuchawki XYZ"
      verified={2}
      total={6}
      disabled={disabled}
      busy={false}
      onConfirm={onConfirm}
    />,
    { apiClient: createMockApiClient(), sessionAdapter: createAuthenticatedSessionAdapter() }
  );
  return { onConfirm };
}

describe('BenchNotFound (#4353)', () => {
  it('should offer the hold wording under the hold rule and ask before holding', async () => {
    const { onConfirm } = mount('hold');

    await userEvent.click(screen.getByRole('button', { name: /Hold the parcel/i }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText(/Missing: Słuchawki XYZ/)).toBeInTheDocument();
    expect(screen.getByText(/2 of 6 units stay recorded/i)).toBeInTheDocument();

    const buttons = screen.getAllByRole('button', { name: /Hold the parcel/i });
    await userEvent.click(buttons[buttons.length - 1]);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('should offer the report wording under the report rule and confirm once', async () => {
    const { onConfirm } = mount('report');

    await userEvent.click(screen.getByRole('button', { name: /Tell the office/i }));
    const buttons = screen.getAllByRole('button', { name: /Tell the office/i });
    await userEvent.click(buttons[buttons.length - 1]);

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('should be disabled while the parcel is stopped or the bench is offline', () => {
    mount('hold', true);

    expect(screen.getByRole('button', { name: /Hold the parcel/i })).toBeDisabled();
  });
});
