/**
 * Trigger page tests (#4401, #4400)
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { PermissionValues } from '../../shared/auth/session.types';
import { testRule, testVocabulary } from '../../features/automation/components/automation-test-fixtures';
import { AutomationTriggerPage } from './automation-trigger-page';
import { getMessages } from '../../shared/i18n';

const NO_RUNS = { runs: [], limit: 20, hasMore: false, recordingAvailable: true, note: null };

function render(path: string, options: { rules?: unknown[]; operator?: boolean; emitted?: boolean } = {}) {
  const listByTrigger = vi.fn().mockResolvedValue({
    items: options.rules ?? [],
    droppedCount: 0,
    envelopeUnreadable: false,
  });
  const listRunFeed = vi.fn().mockResolvedValue(NO_RUNS);
  const replace = vi.fn().mockResolvedValue(testRule());
  const remove = vi.fn().mockResolvedValue(undefined);
  const apiClient = createMockApiClient({
    automations: {
      listByTrigger,
      listRunFeed,
      replace,
      remove,
      getVocabulary: vi
        .fn()
        .mockResolvedValue(testVocabulary({ emitted: { 'return.disposed': options.emitted ?? true } })),
      listRuns: vi.fn().mockResolvedValue(NO_RUNS),
    },
  });
  renderWithProviders(
    <Routes>
      <Route path="/automations/:trigger" element={<AutomationTriggerPage />} />
    </Routes>,
    {
      apiClient,
      route: path,
      sessionAdapter: createAuthenticatedSessionAdapter({
        id: 'u1',
        username: 'u',
        email: 'u@example.com',
        role: options.operator ? 'operator' : 'admin',
        permissions: options.operator ? ['automations:read'] : [...PermissionValues],
        analyticsConsent: true,
      }),
    },
  );
  return { listByTrigger, listRunFeed, replace, remove };
}

describe('AutomationTriggerPage', () => {
  it('should ask for the runs of this event only', async () => {
    const { listRunFeed } = render('/automations/order.packed', { rules: [testRule()] });

    expect(await screen.findByText('Packed: tell the marketplace')).toBeInTheDocument();
    expect(listRunFeed.mock.calls[0][0]).toEqual({ trigger: 'order.packed' });
  });

  it('should show the event mode, what it can do, and the empty states', async () => {
    render('/automations/order.on_hold_for');

    expect(await screen.findByText('On a clock')).toBeInTheDocument();
    expect(await screen.findByText('No rules for this event')).toBeInTheDocument();
    expect(screen.getByText('This event has not run anything yet.')).toBeInTheDocument();
    expect(screen.getByText('Release the hold')).toHaveClass('is-off');
  });

  it('should show the event mode for an event that fires on a write', async () => {
    render('/automations/order.packed');

    expect(await screen.findByText('When it happens')).toBeInTheDocument();
  });

  it('should say an unemitted event does not happen yet', async () => {
    render('/automations/return.disposed', { emitted: false });

    expect(await screen.findAllByText(getMessages('automation').index.soonNote)).not.toHaveLength(0);
  });

  it('should answer an unknown event with a page and fetch nothing', async () => {
    const { listByTrigger, listRunFeed } = render('/automations/xyz');

    expect(await screen.findByText('There is no such event. Go back to the automations list.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All automations' })).toHaveAttribute('href', '/automations');
    expect(listByTrigger).not.toHaveBeenCalled();
    expect(listRunFeed).not.toHaveBeenCalled();
  });

  it('should give an operator no new-rule button', async () => {
    render('/automations/order.packed', { operator: true });

    expect(await screen.findByText('No rules for this event')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New rule' })).toBeNull();
  });

  it('should send moneyAcknowledged only when arming a money rule', async () => {
    const rule = testRule({ isActive: false, hasIrreversibleAction: true });
    const { replace } = render('/automations/order.packed', { rules: [rule] });

    await userEvent.click(await screen.findByRole('switch', { name: /^Switch on:/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('This rule has a step that cannot be undone')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch on the rule' }));

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0][1]).toMatchObject({ isActive: true, moneyAcknowledged: true });
  });

  it('should switch a money rule off without asking', async () => {
    const rule = testRule({ isActive: true, hasIrreversibleAction: true });
    const { replace } = render('/automations/order.packed', { rules: [rule] });

    await userEvent.click(await screen.findByRole('switch', { name: /^Switch off:/ }));

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0][1]).not.toHaveProperty('moneyAcknowledged');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('should delete after a confirm that lands on the safe button first', async () => {
    const { remove } = render('/automations/order.packed', { rules: [testRule()] });

    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete rule' }));

    expect(remove).toHaveBeenCalledWith('rule-1');
  });
});
