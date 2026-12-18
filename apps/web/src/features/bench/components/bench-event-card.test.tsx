import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { BenchEventCard, type BenchEventKind } from './bench-event-card';

describe('BenchEventCard (#4354)', () => {
  it.each<[BenchEventKind, RegExp]>([
    ['reassigned', /belongs to another packer now/i],
    ['done-elsewhere', /already marked this parcel as done/i],
    ['gone', /no longer at this bench/i],
  ])('should say what happened for %s and offer the way back', async (kind, text) => {
    const onBack = vi.fn();
    renderWithProviders(<BenchEventCard kind={kind} onBack={onBack} />, {
      apiClient: createMockApiClient(),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(screen.getByText(text)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Back to the queue/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
