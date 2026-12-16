import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { Connection } from '../../connections';
import { AutomationChannelScope } from './automation-channel-scope';

const CHANNELS = Array.from({ length: 25 }, (_, i) => ({
  id: `c${String(i + 1)}`,
  name: `Sklep ${String(i + 1).padStart(2, '0')}`,
  platformType: 'woocommerce',
})) as unknown as Connection[];

function Harness(): ReactElement {
  const [ids, setIds] = useState<string[]>([]);
  return (
    <AutomationChannelScope
      channels={CHANNELS}
      scope="some"
      channelIds={ids}
      onScopeChange={() => undefined}
      onChannelIdsChange={setIds}
    />
  );
}

function render(): void {
  renderWithProviders(<Harness />, {
    apiClient: createMockApiClient(),
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
}

describe('AutomationChannelScope (#4472)', () => {
  it('should page a long list ten at a time', async () => {
    const user = userEvent.setup();
    render();
    expect(screen.getAllByRole('checkbox')).toHaveLength(10);
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Sklep 11')).toBeInTheDocument();
  });

  it('should search, tick every match, and count them in the tabs', async () => {
    const user = userEvent.setup();
    render();
    await user.type(screen.getByRole('searchbox', { name: 'Search channels' }), 'Sklep 2');
    // Sklep 20 to 25.
    expect(screen.getAllByRole('checkbox')).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: 'Select 6 in the list' }));
    expect(screen.getByRole('tab', { name: /Selected 6/ })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Not selected/ }));
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});
