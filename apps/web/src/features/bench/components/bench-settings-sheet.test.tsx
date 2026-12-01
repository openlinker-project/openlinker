import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { readBenchSettings } from '../lib/bench-settings';
import { BenchSettingsSheet } from './bench-settings-sheet';
import { getMessages, interpolate } from '../../../shared/i18n';

function mount(permissions: readonly string[] = ['bench:write']) {
  renderWithProviders(<BenchSettingsSheet open onOpenChange={() => undefined} />, {
    apiClient: createMockApiClient(),
    sessionAdapter: createAuthenticatedSessionAdapter({
      id: 'u',
      username: 'Kasia',
      email: null,
      role: 'packer',
      permissions: permissions as never,
      analyticsConsent: true,
    }),
  });
}

describe('BenchSettingsSheet (#4359)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('should save the print mode in this browser only', async () => {
    mount();

    await userEvent.click(await screen.findByRole('radio', { name: /Kiosk mode/i }));

    expect(readBenchSettings().printMode).toBe('kiosk');
  });

  it('should switch auto-print on and say what happens', async () => {
    mount();

    await userEvent.click(await screen.findByRole('switch', { name: /Label/i }));

    expect(readBenchSettings().autoPrint.label).toBe(true);
    const settingsCopy = getMessages('bench').stage.settings;
    expect(
      screen.getByText(interpolate(settingsCopy.effectDialog, { names: settingsCopy.auto.label.toLowerCase() }))
    ).toBeInTheDocument();
  });

  it('should show PrintNode disabled', async () => {
    mount();

    expect(await screen.findByRole('radio', { name: /PrintNode/i })).toBeDisabled();
  });

  it('should say the shared rules belong to the administrator for a packer', async () => {
    mount(['bench:write']);

    expect(await screen.findByText(/An admin sets the rules shared by the warehouse/i)).toBeInTheDocument();
  });
});
