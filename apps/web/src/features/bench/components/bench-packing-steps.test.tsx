import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchPackingStep } from '../api/bench-parcel.types';
import { BenchPackingSteps } from './bench-packing-steps';

const steps: BenchPackingStep[] = [
  { index: 0, text: 'Owiń folią bąbelkową', tickedAt: '2026-11-30T10:00:00Z' },
  { index: 1, text: 'Włóż do osobnego kartonika', tickedAt: null },
];

function mount(props: { steps?: BenchPackingStep[]; disabled?: boolean }) {
  const onTick = vi.fn();
  renderWithProviders(
    <BenchPackingSteps steps={props.steps ?? steps} disabled={props.disabled ?? false} onTick={onTick} />,
    {
      apiClient: createMockApiClient(),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    }
  );
  return { onTick };
}

describe('BenchPackingSteps (#4352)', () => {
  it('should show how many steps are ticked', () => {
    mount({});

    expect(screen.getByTestId('bench-packing-steps').textContent).toContain('1/2');
  });

  it('should tick a step by clicking it', async () => {
    const { onTick } = mount({});

    await userEvent.click(screen.getByRole('button', { name: /osobnego kartonika|separate box/i }));

    expect(onTick).toHaveBeenCalledWith(1);
  });

  it('should disable every step while the bench is stopped or offline', () => {
    mount({ disabled: true });

    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });

  it('should say the steps are done once every one is ticked', () => {
    mount({ steps: steps.map((step) => ({ ...step, tickedAt: '2026-11-30T10:00:00Z' })) });

    expect(screen.getByText(/Możesz skanować|You can scan/i)).toBeInTheDocument();
  });

  it('should render nothing for a line without steps', () => {
    mount({ steps: [] });

    expect(screen.queryByTestId('bench-packing-steps')).not.toBeInTheDocument();
  });
});
