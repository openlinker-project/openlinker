import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { AutomationOtherEvents } from './automation-other-events';
import { testVocabulary } from './automation-test-fixtures';

describe('AutomationOtherEvents', () => {
  it('should count the working steps of each event', () => {
    renderWithProviders(
      <AutomationOtherEvents
        triggers={['order.packed']}
        vocabulary={testVocabulary()}
        noRulesAtAll={false}
        canWrite
        onAdd={vi.fn()}
      />,
    );

    expect(screen.getByText('Other events')).toBeInTheDocument();
    expect(
      screen.getByText('Can: notify the sales channel, send an email; not ready yet: 1 more'),
    ).toBeInTheDocument();
  });

  it('should call the list Events when no rule exists at all', () => {
    renderWithProviders(
      <AutomationOtherEvents
        triggers={['order.packed']}
        vocabulary={testVocabulary()}
        noRulesAtAll
        canWrite
        onAdd={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Events' })).toBeInTheDocument();
  });

  it('should say an unemitted event does not happen yet instead of counting steps', () => {
    renderWithProviders(
      <AutomationOtherEvents
        triggers={['return.disposed']}
        vocabulary={testVocabulary({ emitted: { 'return.disposed': false } })}
        noRulesAtAll={false}
        canWrite
        onAdd={vi.fn()}
      />,
    );

    expect(screen.getByText('Not available yet')).toBeInTheDocument();
    expect(screen.queryByText(/Working steps/)).toBeNull();
  });

  it('should give a writer a plus button named after the event', async () => {
    const onAdd = vi.fn();
    renderWithProviders(
      <AutomationOtherEvents
        triggers={['order.packed']}
        vocabulary={testVocabulary()}
        noRulesAtAll={false}
        canWrite
        onAdd={onAdd}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add a rule: An order is marked as packed' }));
    expect(onAdd).toHaveBeenCalledWith('order.packed');
  });

  it('should give a reader no plus button', () => {
    renderWithProviders(
      <AutomationOtherEvents
        triggers={['order.packed']}
        vocabulary={testVocabulary()}
        noRulesAtAll={false}
        canWrite={false}
        onAdd={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button')).toBeNull();
  });
});
