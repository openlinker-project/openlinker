/**
 * Run log page tests (#4407)
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { testRule } from '../../features/automation/components/automation-test-fixtures';
import { AutomationActivityPage } from './automation-activity-page';

const LOG = { runs: [], limit: 50, hasMore: false, recordingAvailable: true, note: null };

function Where(): null {
  const location = useLocation();
  (globalThis as { __search?: string }).__search = location.search;
  return null;
}

function render(route: string, options: { log?: unknown; rules?: unknown[] } = {}) {
  const listRunFeed = vi.fn().mockResolvedValue(options.log ?? LOG);
  const apiClient = createMockApiClient({
    automations: {
      listRunFeed,
      listAll: vi.fn().mockResolvedValue({ items: options.rules ?? [testRule()], droppedCount: 0, envelopeUnreadable: false }),
      getVocabulary: vi.fn().mockResolvedValue({}),
    },
  });
  renderWithProviders(
    <>
      <Where />
      <Routes>
        <Route path="/automations/activity" element={<AutomationActivityPage />} />
      </Routes>
    </>,
    { apiClient, route, sessionAdapter: createAuthenticatedSessionAdapter() },
  );
  return { listRunFeed };
}

describe('AutomationActivityPage', () => {
  it('should send the exact-number filter as `reference`, not `orderId`', async () => {
    const { listRunFeed } = render('/automations/activity?reference=123456789');

    await waitFor(() => expect(listRunFeed).toHaveBeenCalled());
    expect(listRunFeed.mock.calls[0][0]).toEqual({ reference: '123456789' });
  });

  it('should commit the typed number to the URL on Enter, not per keystroke', async () => {
    const user = userEvent.setup();
    render('/automations/activity');

    await user.type(await screen.findByLabelText('Exact order or return number'), '555{Enter}');

    await waitFor(() => expect((globalThis as { __search?: string }).__search).toBe('?reference=555'));
  });

  it('should write the attention filter and the outcome to the URL', async () => {
    const user = userEvent.setup();
    render('/automations/activity');

    await user.click(await screen.findByRole('button', { name: 'Needs attention' }));
    await waitFor(() => expect((globalThis as { __search?: string }).__search).toContain('attentionOnly=true'));
    await user.click(screen.getByRole('radio', { name: 'Failed' }));
    await waitFor(() => expect((globalThis as { __search?: string }).__search).toContain('outcome=failed'));
  });

  it('should show the rule chip with a name, never the id', async () => {
    render('/automations/activity?ruleId=rule-1');

    expect(await screen.findByRole('button', { name: /Rule: Packed: tell the marketplace/ })).toBeInTheDocument();
    expect(screen.queryByText(/rule-1/)).toBeNull();
  });

  it('should offer to clear filters only while one is active', async () => {
    const user = userEvent.setup();
    render('/automations/activity?outcome=failed');

    await user.click(await screen.findByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect((globalThis as { __search?: string }).__search).toBe(''));
  });

  it('should say there are no automations yet when no rule exists', async () => {
    render('/automations/activity', { rules: [] });
    expect(await screen.findByText('There are no automations yet')).toBeInTheDocument();
  });

  it('should say the rules have not run when rules exist but no runs do', async () => {
    render('/automations/activity');
    expect(await screen.findByText('The rules have not run anything yet')).toBeInTheDocument();
  });

  it('should explain a filtered-empty list, with the blocked variant', async () => {
    render('/automations/activity?outcome=blocked');
    expect(await screen.findByText('Nothing matches the filters')).toBeInTheDocument();
    expect(screen.getByText('Blocked runs show from the version that records them.')).toBeInTheDocument();
  });

  it('should say the log is not recording instead of claiming nothing ran', async () => {
    render('/automations/activity', { log: { ...LOG, recordingAvailable: false, note: null } });
    expect(await screen.findByText(/The log is not recording runs right now/)).toBeInTheDocument();
    expect(screen.queryByText('The rules have not run anything yet')).toBeNull();
  });
});
