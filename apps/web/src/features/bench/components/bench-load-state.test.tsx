import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { getMessages } from '../../../shared/i18n';
import { BenchLoadState } from './bench-load-state';

function mount(props: Parameters<typeof BenchLoadState>[0]) {
  renderWithProviders(<BenchLoadState {...props} />, {
    apiClient: createMockApiClient(),
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
}

describe('BenchLoadState (#4354)', () => {
  it('should say it is opening while it loads', () => {
    mount({ kind: 'loading' });

    expect(screen.getByRole('status')).toHaveTextContent(getMessages('bench').stage.load.loadingTitle);
  });

  it('should say nothing changed and retry on request when it fails', async () => {
    const onRetry = vi.fn();
    mount({ kind: 'error', onRetry });

    expect(screen.getByText(/Nothing changed/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
