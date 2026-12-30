import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders, createMockApiClient } from '../../../test/test-utils';
import { SourceConnectionPricingRollup } from './source-connection-pricing-rollup';

describe('SourceConnectionPricingRollup', () => {
  it('renders one row per destination with the effective rule sentence and no write affordance', async () => {
    const asSource = vi.fn().mockResolvedValue([
      {
        destinationConnectionId: 'dest-1',
        destinationLabel: 'Allegro — PL',
        effectiveMode: 'manual',
        effectiveRuleSummary: { type: 'margin', percent: 22, rounding: 'endingIn99' },
        modeOverridden: false,
        ruleOverridden: false,
      },
      {
        destinationConnectionId: 'dest-2',
        destinationLabel: 'Erli — PL',
        effectiveMode: 'automatic',
        effectiveRuleSummary: { type: 'markup', percent: 15, rounding: 'none' },
        modeOverridden: false,
        ruleOverridden: true,
      },
      {
        destinationConnectionId: 'dest-3',
        destinationLabel: 'Kaufland — DE',
        effectiveMode: 'automatic',
        effectiveRuleSummary: { type: 'margin', percent: 22, rounding: 'endingIn99' },
        modeOverridden: true,
        ruleOverridden: false,
      },
      {
        destinationConnectionId: 'dest-4',
        destinationLabel: 'Amazon — DE',
        effectiveMode: 'automatic',
        effectiveRuleSummary: { type: 'markup', percent: 5, rounding: 'none' },
        modeOverridden: true,
        ruleOverridden: true,
      },
    ]);
    const apiClient = createMockApiClient({ pricingSync: { asSource } });

    renderWithProviders(<SourceConnectionPricingRollup connectionId="src-1" />, { apiClient });

    expect(await screen.findByText('Allegro — PL')).toBeInTheDocument();
    expect(screen.getAllByText('22% margin, ends in .99')).toHaveLength(2);
    expect(screen.getByText('15% markup')).toBeInTheDocument();
    expect(screen.getAllByText('publishes at once')).toHaveLength(3);

    // Read-only per ADR decision 2: the only interactive elements are the
    // rows, which open the channel's own page, never a form control that could mutate.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    const rows = screen.getAllByRole('link', { name: /PL|DE/ });
    expect(rows[0]).toHaveAttribute('href', '/connections/dest-1/pricing-sync?source=src-1');
    expect(rows[1]).toHaveAttribute('href', '/connections/dest-2/pricing-sync?source=src-1');
  });

  it('shows an empty state that does not claim nothing consumes this source', async () => {
    const apiClient = createMockApiClient({
      pricingSync: { asSource: vi.fn().mockResolvedValue([]) },
    });

    renderWithProviders(<SourceConnectionPricingRollup connectionId="src-1" />, { apiClient });

    expect(await screen.findByText('No channel has its own rule')).toBeInTheDocument();
  });

  it('renders a destination with no pricing rule with the shop price instead of crashing', async () => {
    const asSource = vi.fn().mockResolvedValue([
      {
        destinationConnectionId: 'dest-1',
        destinationLabel: 'Allegro — PL',
        effectiveMode: 'manual',
        effectiveRuleSummary: null,
        modeOverridden: false,
        ruleOverridden: false,
      },
    ]);
    const apiClient = createMockApiClient({ pricingSync: { asSource } });

    renderWithProviders(<SourceConnectionPricingRollup connectionId="src-1" />, { apiClient });

    expect(await screen.findByText('Allegro — PL')).toBeInTheDocument();
    expect(screen.getByText('Same as the shop')).toBeInTheDocument();
  });
});
