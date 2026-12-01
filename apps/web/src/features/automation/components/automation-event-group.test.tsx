import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { AutomationEventGroup } from './automation-event-group';
import { testVocabulary } from './automation-test-fixtures';

describe('AutomationEventGroup', () => {
  it('should link the event name to its page and show the add action to a writer', async () => {
    const onAdd = vi.fn();
    renderWithProviders(
      <AutomationEventGroup trigger="order.packed" vocabulary={testVocabulary()} canWrite onAdd={onAdd}>
        <p>rules</p>
      </AutomationEventGroup>,
    );

    expect(screen.getByRole('link', { name: 'An order is marked as packed' })).toHaveAttribute(
      'href',
      '/automations/order.packed',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onAdd).toHaveBeenCalledWith('order.packed');
  });

  it('should hide the add action from a session that cannot write', () => {
    renderWithProviders(
      <AutomationEventGroup trigger="order.packed" vocabulary={testVocabulary()} canWrite={false} onAdd={vi.fn()}>
        <p>rules</p>
      </AutomationEventGroup>,
    );

    expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull();
  });

  it('should mark an event nothing raises', () => {
    renderWithProviders(
      <AutomationEventGroup
        trigger="return.disposed"
        vocabulary={testVocabulary({ emitted: { 'return.disposed': false } })}
        canWrite
        onAdd={vi.fn()}
      >
        <p>rules</p>
      </AutomationEventGroup>,
    );

    expect(screen.getByText('not available yet')).toBeInTheDocument();
  });

  it('should not mark an event that is raised', () => {
    renderWithProviders(
      <AutomationEventGroup trigger="order.packed" vocabulary={testVocabulary()} canWrite onAdd={vi.fn()}>
        <p>rules</p>
      </AutomationEventGroup>,
    );

    expect(screen.queryByText('not available yet')).toBeNull();
  });
});
