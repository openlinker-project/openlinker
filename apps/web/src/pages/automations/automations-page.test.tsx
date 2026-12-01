/**
 * Automations index tests (#4397, #4398)
 *
 * One rules request, rules grouped under their event, and a state for every way
 * the read can end that says only what is known: an unreadable envelope must
 * never become the first-run card, packers never reach a request.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { PermissionValues, type SessionUser } from '../../shared/auth/session.types';
import { testRule, testVocabulary } from '../../features/automation/components/automation-test-fixtures';
import { AutomationsPage } from './automations-page';

function user(role: string, permissions: SessionUser['permissions']): SessionUser {
  return { id: 'u1', username: role, email: `${role}@example.com`, role, permissions, analyticsConsent: true };
}

interface Options {
  rules?: unknown;
  attention?: number | 'fail';
  as?: 'admin' | 'operator' | 'packer';
  vocabularyFails?: boolean;
}

function render(options: Options = {}) {
  const listAll = vi.fn().mockResolvedValue(
    options.rules ?? { items: [testRule()], droppedCount: 0, envelopeUnreadable: false },
  );
  const getVocabulary = options.vocabularyFails
    ? vi.fn().mockRejectedValue(new Error('boom'))
    : vi.fn().mockResolvedValue(testVocabulary());
  const getAttentionCount =
    options.attention === 'fail'
      ? vi.fn().mockRejectedValue(new Error('boom'))
      : vi.fn().mockResolvedValue(options.attention ?? 0);
  const apiClient = createMockApiClient({ automations: { listAll, getVocabulary, getAttentionCount } });
  const session =
    options.as === 'operator'
      ? user('operator', ['automations:read'])
      : options.as === 'packer'
        ? user('packer', [])
        : user('admin', [...PermissionValues]);
  renderWithProviders(<AutomationsPage />, {
    apiClient,
    route: '/automations',
    sessionAdapter: createAuthenticatedSessionAdapter(session),
  });
  return { listAll, getVocabulary, getAttentionCount };
}

describe('AutomationsPage', () => {
  it('should load every rule with one request and group it under its event', async () => {
    const { listAll } = render();

    expect(await screen.findByText('Packed: tell the marketplace')).toBeInTheDocument();
    expect(listAll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'An order is marked as packed' })).toBeInTheDocument();
    expect(screen.getByText('Other events')).toBeInTheDocument();
  });

  it('should show the attention banner with the count and a badge on the log', async () => {
    render({ attention: 3 });

    expect(await screen.findByText('3 runs stopped and wait for a decision')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /3 runs stopped/ })).toHaveAttribute(
      'href',
      '/automations/activity?attentionOnly=true',
    );
  });

  it('should show no banner at zero', async () => {
    render({ attention: 0 });

    await screen.findByText('Packed: tell the marketplace');
    expect(screen.queryByText(/stopped and wait/)).toBeNull();
  });

  it('should hide the banner and keep the page when the attention count fails', async () => {
    render({ attention: 'fail' });

    expect(await screen.findByText('Packed: tell the marketplace')).toBeInTheDocument();
    expect(screen.queryByText(/stopped and wait/)).toBeNull();
  });

  it('should offer the first-run card only when the read settled with no rule', async () => {
    render({ rules: { items: [], droppedCount: 0, envelopeUnreadable: false } });

    expect(await screen.findByText('Start with one rule')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Events' })).toBeInTheDocument();
  });

  it('should say it could not read the list rather than offering the first-run card', async () => {
    render({ rules: { items: [], droppedCount: 0, envelopeUnreadable: true } });

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Start with one rule')).toBeNull();
  });

  it('should warn about rows this version cannot read and still show the rest', async () => {
    render({ rules: { items: [testRule()], droppedCount: 2, envelopeUnreadable: false } });

    expect(await screen.findByText(/2 rules cannot be read by this version/)).toBeInTheDocument();
    expect(screen.getByText('Packed: tell the marketplace')).toBeInTheDocument();
  });

  it('should show the load error when the vocabulary fails', async () => {
    render({ vocabularyFails: true });

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the automations');
  });

  it('should give an operator the read-only note and no write affordance', async () => {
    render({ as: 'operator' });

    expect(
      await screen.findByText('Your account can view automations but cannot change them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New automation' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
  });

  it('should deny a packer without a single automations request', async () => {
    const { listAll, getVocabulary, getAttentionCount } = render({ as: 'packer' });

    expect(await screen.findByText('No access')).toBeInTheDocument();
    expect(listAll).not.toHaveBeenCalled();
    expect(getVocabulary).not.toHaveBeenCalled();
    expect(getAttentionCount).not.toHaveBeenCalled();
  });
});
