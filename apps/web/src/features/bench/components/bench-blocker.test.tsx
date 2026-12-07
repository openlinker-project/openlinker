import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { BenchBlocker, type BenchBlockerKind } from './bench-blocker';
import { getMessages } from '../../../shared/i18n';

function mount(kind: BenchBlockerKind, reason: string | null = null) {
  const onBack = vi.fn();
  renderWithProviders(<BenchBlocker kind={kind} reason={reason} onBack={onBack} />, {
    apiClient: createMockApiClient(),
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return { onBack };
}

describe('BenchBlocker (#4354)', () => {
  it('should name the hold reason and say where the box goes', () => {
    mount('held', 'stock-shortfall');

    expect(screen.getByRole('alertdialog').textContent).toMatch(/put on hold · Missing stock/i);
    expect(screen.getByText(/Put the box with the held parcels/i)).toBeInTheDocument();
  });

  it('should fall back to the generic reason for one it does not know', () => {
    mount('held', 'something-new');

    expect(screen.getByRole('alertdialog').textContent).toMatch(/Held/i);
  });

  it('should say a cancelled order has nothing to pack', () => {
    mount('cancelled');

    expect(screen.getByText(/nothing to pack/i)).toBeInTheDocument();
  });

  it('should offer exactly one way out: back to the list', async () => {
    const { onBack } = mount('held', 'operator');

    await userEvent.click(screen.getByRole('button', { name: getMessages('bench').stage.blocker.setAside }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
