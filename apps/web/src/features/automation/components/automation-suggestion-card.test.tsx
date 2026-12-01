/**
 * Suggestion card tests (#4398)
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { AutomationSuggestionCard } from './automation-suggestion-card';

describe('AutomationSuggestionCard', () => {
  it('should offer exactly one rule as a sentence', () => {
    renderWithProviders(<AutomationSuggestionCard onSetUp={vi.fn()} onStartFromScratch={vi.fn()} />);

    expect(screen.getByText('Start with one rule')).toBeInTheDocument();
    expect(screen.getByText('When an order is marked as packed')).toBeInTheDocument();
    expect(screen.getByText('notify the sales channel')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('should route both buttons to their handlers', async () => {
    const onSetUp = vi.fn();
    const onStartFromScratch = vi.fn();
    renderWithProviders(
      <AutomationSuggestionCard onSetUp={onSetUp} onStartFromScratch={onStartFromScratch} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add this rule' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start from scratch' }));

    expect(onSetUp).toHaveBeenCalledTimes(1);
    expect(onStartFromScratch).toHaveBeenCalledTimes(1);
  });

  it('should show no buttons to a session that cannot write', () => {
    renderWithProviders(<AutomationSuggestionCard />);

    expect(screen.queryByRole('button')).toBeNull();
  });
});
