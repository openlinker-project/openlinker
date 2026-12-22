/**
 * Availability panel tests (#4398)
 *
 * Complete and honest: every action is listed, a working one says so, and a
 * blocked one gives our own sentence (the server's reason is only a fallback).
 */
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { AutomationActionAvailabilityPanel } from './automation-action-availability-panel';
import type { AutomationActionVocabulary } from '../api/automation.types';
import { getMessages } from '../../../shared/i18n';

const ACTIONS: AutomationActionVocabulary[] = [
  { action: 'relay-status-to-source', availability: 'available', reason: null, irreversible: false },
  { action: 'send-email', availability: 'partial', reason: 'API process only', irreversible: false },
  { action: 'place-hold', availability: 'unavailable', reason: 'Server wording', irreversible: false },
  { action: 'dispatch-shipment', availability: 'unavailable', reason: 'Server wording', irreversible: true },
  { action: 'mystery', availability: 'unavailable', reason: 'Only the server knows', irreversible: false },
];

describe('AutomationActionAvailabilityPanel', () => {
  it('should list every action, including the ones that cannot run', () => {
    renderWithProviders(<AutomationActionAvailabilityPanel actions={ACTIONS} />);

    expect(screen.getAllByRole('listitem')).toHaveLength(ACTIONS.length);
  });

  it('should say what a working step does instead of a bare status', () => {
    renderWithProviders(<AutomationActionAvailabilityPanel actions={ACTIONS} />);

    const does = getMessages('automation').aside.does as Record<string, string>;
    for (const action of ACTIONS.filter((a) => a.availability !== 'unavailable')) {
      expect(screen.getByText(does[action.action])).toBeInTheDocument();
    }
    expect(screen.queryByText('Works.')).toBeNull();
  });

  it('should use our own sentence for a blocked action and the server reason only as a fallback', () => {
    renderWithProviders(<AutomationActionAvailabilityPanel actions={ACTIONS} />);

    expect(
      screen.getByText((getMessages('automation').availabilityReasons as Record<string, string>)['place-hold'])
    ).toBeInTheDocument();
    expect(screen.getByText('Only the server knows')).toBeInTheDocument();
    expect(screen.queryByText('Server wording')).toBeNull();
  });

  it('should flag an action that spends money', () => {
    renderWithProviders(<AutomationActionAvailabilityPanel actions={ACTIONS} />);

    expect(screen.getAllByRole('button', { name: 'What “Cannot be undone” means' })).toHaveLength(1);
  });
});
