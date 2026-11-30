/**
 * Pack policy rules and restore (#4387, 4.3)
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Connection } from '../../connections';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { PackingDeviceNote } from './packing-device-note';
import { PackPolicyRules } from './pack-policy-rules';
import type { PackingRulesContext } from './packing-rules';

function setup(config: Record<string, unknown>, disabled = false) {
  const connection = {
    id: 'c1',
    name: 'OMS',
    platformType: 'openlinker',
    status: 'active',
    config,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as unknown as Connection;
  const apiClient = createMockApiClient();
  (apiClient.connections.getById as ReturnType<typeof vi.fn>).mockResolvedValue(connection);
  const update = apiClient.connections.update as ReturnType<typeof vi.fn>;
  update.mockResolvedValue(connection);
  const onSaved = vi.fn();
  const context: PackingRulesContext = { connection, disabled, disabledTitle: undefined, onSaved };
  renderWithProviders(
    <>
      <PackPolicyRules context={context} />
      <PackingDeviceNote context={context} />
    </>,
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() }
  );
  return { update, onSaved };
}

describe('PackPolicyRules', () => {
  it('should show the defaults with their tags when nothing is saved', () => {
    setup({});

    expect(screen.getByRole('radio', { name: /Remind about printouts/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Stay on the packed parcel/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Hold the parcel/ })).toBeChecked();
    expect(screen.getAllByText('as today')).toHaveLength(2);
    expect(screen.getByText('default')).toBeInTheDocument();
    expect(screen.getAllByText('Applies from the next parcel opened.')).toHaveLength(3);
  });

  it('should write the full packPolicy with only the chosen field changed and no other key touched', async () => {
    const { update, onSaved } = setup({ keep: 1, autoDispatch: { enabled: false } });

    fireEvent.click(screen.getByRole('radio', { name: /Open my next one/ }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith('c1', {
      config: {
        keep: 1,
        autoDispatch: { enabled: false },
        packPolicy: { doneCheck: 'printed', afterDone: 'nextMine', shelf: 'hold' },
      },
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('should disable every card and hide restore for a role without write access', () => {
    setup({ packPolicy: { shelf: 'report' } }, true);

    expect(screen.getByRole('radio', { name: /Hold the parcel/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Restore the defaults' })).not.toBeInTheDocument();
  });
});

describe('PackingDeviceNote restore', () => {
  it('should be hidden while every value is a default', () => {
    setup({});

    expect(screen.queryByRole('button', { name: 'Restore the defaults' })).not.toBeInTheDocument();
  });

  it('should write the default policy and switch labels off in ONE request, keeping the label fields', async () => {
    const { update } = setup({
      packPolicy: { doneCheck: 'none', afterDone: 'nextFree', shelf: 'report' },
      autoDispatch: { enabled: true, parcelTemplate: 'medium', defaultWeightGrams: 700, lengthMm: 300, widthMm: 200, heightMm: 100 },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Restore the defaults' }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith('c1', {
      config: {
        packPolicy: { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold' },
        autoDispatch: { enabled: false, parcelTemplate: 'medium', defaultWeightGrams: 700, lengthMm: 300, widthMm: 200, heightMm: 100 },
      },
    });
  });
});
