import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { AutomationRuleCard, type AutomationRuleCardProps } from './automation-rule-card';
import { testRule, testVocabulary } from './automation-test-fixtures';
import { getMessages } from '../../../shared/i18n';

function render(props: Partial<AutomationRuleCardProps> = {}) {
  const onToggle = vi.fn();
  const onDelete = vi.fn();
  const onEdit = vi.fn();
  const apiClient = createMockApiClient({
    automations: {
      listRuns: vi.fn().mockResolvedValue({
        runs: [],
        limit: 20,
        hasMore: false,
        recordingAvailable: true,
        note: null,
      }),
    },
  });
  renderWithProviders(
    <AutomationRuleCard
      rule={testRule()}
      vocabulary={testVocabulary()}
      canWrite
      connectionName={() => 'Main shop'}
      onToggle={onToggle}
      onDelete={onDelete}
      onEdit={onEdit}
      {...props}
    />,
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
  );
  return { onToggle, onDelete, onEdit };
}

describe('AutomationRuleCard', () => {
  it('should name the channels apart from the conditions (#4472)', () => {
    render({
      rule: testRule({
        conditions: [
          { field: 'sourceConnection', op: 'in', value: ['c1'] },
          { field: 'orderCountry', op: 'eq', value: 'PL' },
          { field: 'orderTotalGross', op: 'gte', amount: '2000', currency: 'PLN' },
        ],
      }),
    });

    expect(screen.getByText('Channels')).toBeInTheDocument();
    expect(screen.getByText(/Main shop/)).toBeInTheDocument();
    expect(screen.getByText(/at least 2000,00 PLN|at least 2,000.00 PLN/)).toBeInTheDocument();
  });

  it('should say every order when there are no conditions', () => {
    render();
    expect(screen.getByText(/Every order/)).toBeInTheDocument();
  });

  it('should stop at the first step with the error note when that step cannot run', () => {
    render({
      rule: testRule({ actions: [{ action: 'dispatch-shipment' }, { action: 'relay-status-to-source' }] }),
    });

    expect(screen.getByText(/cannot do anything yet: the first step does not work/)).toBeInTheDocument();
  });

  it('should name the step it stops at when earlier steps work', () => {
    render({
      rule: testRule({ actions: [{ action: 'send-email' }, { action: 'dispatch-shipment' }] }),
    });

    expect(screen.getByText(/runs step 1, then stops at step 2/)).toBeInTheDocument();
  });

  it('should show no stop note when every step works', () => {
    render();
    expect(screen.queryByText(/stops at step/)).toBeNull();
    expect(screen.queryByText(/cannot do anything yet/)).toBeNull();
  });

  it('should say an unemitted event does not happen yet', () => {
    render({
      rule: testRule({ trigger: 'return.disposed', actions: [{ action: 'send-email' }] }),
      vocabulary: testVocabulary({ emitted: { 'return.disposed': false } }),
    });

    expect(screen.getByText(getMessages('automation').index.soonNote)).toBeInTheDocument();
  });

  it('should show the money badge and the last run', () => {
    render({
      rule: testRule({
        hasIrreversibleAction: true,
        lastRun: { outcome: 'failed', firedAt: new Date().toISOString() },
      }),
    });

    expect(screen.getByRole('button', { name: 'What “Cannot be undone” means' })).toBeInTheDocument();
    expect(screen.getByText(/^Failed/)).toBeInTheDocument();
  });

  it('should say a rule that never ran has not run yet', () => {
    render();
    expect(screen.getByText('Has not run yet')).toBeInTheDocument();
  });

  it('should mark a buyer-email rule as the system’s, open it in the composer and link to the email editor (#4472)', () => {
    render({
      rule: testRule({
        actions: [{ action: 'send-email', recipient: { kind: 'buyer' }, buyerEmailTemplate: 'shipped' }],
      }),
    });

    expect(screen.getByText('Buyer email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Packed: tell the marketplace' })).toBeInTheDocument();
    expect(screen.getByTestId('automation-rule-edit-email')).toHaveAttribute('href', '/automations/emails/shipped');
  });

  it('should show the label clash only when auto-dispatch is on', () => {
    const rule = testRule({ actions: [{ action: 'dispatch-shipment' }] });
    const { unmount } = renderWithProvidersClash(rule, true);
    expect(screen.getByText(/second label for the same order/)).toBeInTheDocument();
    unmount();
  });

  it('should not show the label clash while auto-dispatch is off', () => {
    render({ rule: testRule({ actions: [{ action: 'dispatch-shipment' }] }), autoDispatchOn: false });
    expect(screen.queryByText(/second label for the same order/)).toBeNull();
  });

  it('should disable the switch for a session that cannot write', () => {
    render({ canWrite: false });
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  it('should switch off with an accessible name carrying the rule name', async () => {
    const { onToggle } = render();
    await userEvent.click(screen.getByRole('switch', { name: 'Switch off: Packed: tell the marketplace' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('should offer edit, duplicate, history and delete to an admin on a normal rule', async () => {
    render({ onDuplicate: vi.fn() });
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));

    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Show history' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });

  it('should offer only the history to an operator', async () => {
    render({ canWrite: false });
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));

    expect(await screen.findByRole('menuitem', { name: 'Show history' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
  });

  it('should open an empty history with the empty note and the log link', async () => {
    render();
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show history' }));

    expect(await screen.findByRole('link', { name: 'Every run of this rule' })).toHaveAttribute(
      'href',
      '/automations/activity?ruleId=rule-1',
    );
  });
});

function renderWithProvidersClash(rule: ReturnType<typeof testRule>, autoDispatchOn: boolean) {
  const apiClient = createMockApiClient();
  return renderWithProviders(
    <AutomationRuleCard
      rule={rule}
      vocabulary={testVocabulary()}
      canWrite
      autoDispatchOn={autoDispatchOn}
      connectionName={() => null}
      onToggle={vi.fn()}
    />,
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
  );
}
