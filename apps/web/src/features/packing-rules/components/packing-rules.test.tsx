/**
 * PackingRules shell (#4387, 4.1)
 *
 * Access gating, the connection selector, and the save indicator.
 */
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Connection } from '../../connections';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { PackingRules } from './packing-rules';

function connection(id: string, name: string): Connection {
  return {
    id,
    name,
    platformType: 'openlinker',
    status: 'active',
    config: {},
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as unknown as Connection;
}

const MAIN = connection('c1', 'OpenLinker OMS - Main');
const KRK = connection('c2', 'OpenLinker OMS - Krakow');

function viewer() {
  return createAuthenticatedSessionAdapter({
    id: 'u3',
    username: 'viewer',
    email: 'v@example.com',
    role: 'viewer',
    permissions: [],
    analyticsConsent: true,
  });
}

describe('PackingRules', () => {
  it('should show the idle save text and no lock note for an admin', async () => {
    renderWithProviders(
      <PackingRules connections={[MAIN]} connection={MAIN} onSelectConnection={vi.fn()} />,
      { apiClient: createMockApiClient(), sessionAdapter: createAuthenticatedSessionAdapter() }
    );

    expect(await screen.findByText('Changes save immediately')).toBeInTheDocument();
    expect(screen.queryByText(/only an admin can change them/)).not.toBeInTheDocument();
  });

  it('should show the lock note and hand disabled=true to the groups without connections:write', async () => {
    renderWithProviders(
      <PackingRules connections={[MAIN]} connection={MAIN} onSelectConnection={vi.fn()} />,
      { apiClient: createMockApiClient(), sessionAdapter: viewer() }
    );

    expect(
      await screen.findByText('You can see the rules, but only an admin can change them.')
    ).toBeInTheDocument();
    // The groups are disabled: every radio sits in a disabled fieldset.
    expect(screen.getAllByRole('radio')[0]).toBeDisabled();
  });

  it('should list the OMS connections and report the chosen one', async () => {
    const onSelect = vi.fn();
    renderWithProviders(
      <PackingRules connections={[MAIN, KRK]} connection={MAIN} onSelectConnection={onSelect} />,
      { apiClient: createMockApiClient(), sessionAdapter: createAuthenticatedSessionAdapter() }
    );

    const select = await screen.findByRole('combobox', { name: 'OMS connection' });
    expect(select).toHaveValue('c1');
    fireEvent.change(select, { target: { value: 'c2' } });

    expect(onSelect).toHaveBeenCalledWith('c2');
  });
});
