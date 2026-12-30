import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuyerBlocklistEntry } from '../api/buyer-blocklist.types';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { BuyerBlocklistSettingsTile } from './buyer-blocklist-settings-tile';

afterEach(cleanup);

describe('BuyerBlocklistSettingsTile (#3599)', () => {
  it('should count the entries', async () => {
    const list = vi.fn().mockResolvedValue([{ id: 'e1' }, { id: 'e2' }] as BuyerBlocklistEntry[]);
    renderWithProviders(<BuyerBlocklistSettingsTile />, {
      apiClient: createMockApiClient({ buyerBlocklist: { list } }),
    });
    expect(await screen.findByText('2 entries')).toBeInTheDocument();
  });

  it('should not read the list when locked', () => {
    const list = vi.fn();
    renderWithProviders(<BuyerBlocklistSettingsTile locked />, {
      apiClient: createMockApiClient({ buyerBlocklist: { list } }),
    });
    expect(list).not.toHaveBeenCalled();
  });
});
