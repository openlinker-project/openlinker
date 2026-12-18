import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { AutomationRun } from '../api/automation.types';
import { AutomationRunList } from './automation-run-list';
import { testVocabulary } from './automation-test-fixtures';

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
  return {
    id: 'run-1', ruleId: 'r1', ruleName: 'Packed: label', trigger: 'order.packed', subjectKind: 'order',
    subjectId: 'ol_order_1', outcome: 'done', steps: [], unreadableStepCount: 0, blockedByRuleIds: null,
    firedAt: new Date().toISOString(), needsAttention: false, retryable: false, retryRefusalReason: null,
    dismissedAt: null, dismissedByUserId: null, retryOfRunId: null, supersededByRetry: false,
    blockedBy: null, subjectReference: '123456789', ...overrides,
  };
}

const FAILED = run({
  outcome: 'failed', needsAttention: true, retryable: true,
  steps: [
    { stepIndex: 0, action: 'dispatch-shipment', status: 'failed', detail: 'English', report: null, syncJobId: null, unavailableReason: null, reasonCode: 'action-unavailable' },
    { stepIndex: 1, action: 'relay-status-to-source', status: 'skipped', detail: 'English skip', report: null, syncJobId: null, unavailableReason: null, reasonCode: 'skipped-after-failure' },
  ],
});

function render(runs: AutomationRun[], props: Partial<Parameters<typeof AutomationRunList>[0]> = {}) {
  const retryRun = vi.fn().mockResolvedValue(runs[0]);
  const dismissRun = vi.fn().mockResolvedValue(runs[0]);
  const apiClient = createMockApiClient({
    automations: { retryRun, dismissRun, getVocabulary: vi.fn().mockResolvedValue(testVocabulary()) },
  });
  renderWithProviders(<AutomationRunList runs={runs} canWrite {...props} />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return { retryRun, dismissRun };
}

describe('AutomationRunList', () => {
  it('should show the order number as a link to the order', () => {
    render([run()]);
    expect(screen.getByRole('link', { name: 'order 123456789' })).toHaveAttribute('href', '/orders/ol_order_1');
  });

  it('should link a return to the return and fall back to the internal id', () => {
    render([run({ subjectKind: 'return', subjectId: 'ret-1', subjectReference: null })]);
    expect(screen.getByRole('link', { name: 'return ret-1' })).toHaveAttribute('href', '/returns/ret-1');
  });

  it('should show our reason per step, never the English detail, when a code is present', () => {
    render([FAILED]);
    expect(screen.getByText('This step does not work yet.')).toBeInTheDocument();
    expect(screen.getByText('Not run because the previous step failed.')).toBeInTheDocument();
    expect(screen.queryByText('English')).toBeNull();
  });

  it('should name the colliding rules of a blocked run, a deleted one included', () => {
    render([run({ outcome: 'blocked', blockedBy: [{ ruleId: 'a', ruleName: 'Rule A' }, { ruleId: 'b', ruleName: null }] })]);
    expect(screen.getByText(/“Rule A” and “a deleted rule”/)).toBeInTheDocument();
  });

  it('should hide the rule name in compact mode', () => {
    render([run()], { compact: true });
    expect(screen.queryByRole('link', { name: 'Packed: label' })).toBeNull();
  });

  it('should mark a retry, a handled run and a run that was retried', () => {
    render([run({ retryOfRunId: 'x' }), run({ id: 'b', dismissedAt: '2026-11-01T00:00:00Z' }), run({ id: 'c', supersededByRetry: true })]);
    expect(screen.getByText('This run repeats an earlier one')).toBeInTheDocument();
    expect(screen.getByText('Marked as handled')).toBeInTheDocument();
    expect(screen.getByText('Ran again. The result is in a new entry')).toBeInTheDocument();
  });

  it('should offer retry and dismiss only to a writer on a stuck run', () => {
    render([FAILED], { canWrite: false });
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
  });

  it('should disable retry with the refusal reason', () => {
    render([{ ...FAILED, retryable: false, retryRefusalReason: 'retry-exhausted' }]);
    expect(screen.getByRole('button', { name: 'Run again' })).toBeDisabled();
    expect(screen.getByText('All 3 reruns are used up. Handle it by hand.')).toBeInTheDocument();
  });

  it('should warn that a retry fails while the failed step does not work', async () => {
    render([FAILED]);
    expect(await screen.findByText('Running it again fails until this step works.')).toBeInTheDocument();
  });

  it('should retry on click', async () => {
    const { retryRun } = render([FAILED]);
    await userEvent.click(screen.getByRole('button', { name: 'Run again' }));
    expect(retryRun).toHaveBeenCalledWith('run-1');
  });

  it('should confirm before marking handled, focusing Cancel', async () => {
    const { dismissRun } = render([FAILED]);
    await userEvent.click(screen.getByRole('button', { name: 'Mark as handled' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dialog).getByText('The failed step must be done by hand. Nothing is retried automatically.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));
    expect(dismissRun).toHaveBeenCalledWith('run-1');
  });
});
