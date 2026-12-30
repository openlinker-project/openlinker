/**
 * OmsOnboardingPage - component spec (#3572)
 */
import { act, screen, waitFor } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { messagesIn } from '../../shared/i18n';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import { OmsOnboardingPage } from './oms-onboarding-page';

const COPY = messagesIn('oms-onboarding', 'en').page;

let queryClient: QueryClient | null = null;
function CaptureQueryClient(): null {
  queryClient = useQueryClient();
  return null;
}

function setup(): { list: ReturnType<typeof vi.fn>; listLocations: ReturnType<typeof vi.fn> } {
  const list = vi.fn().mockResolvedValue([sampleConnection]);
  const listLocations = vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 });
  renderWithProviders(
    <>
      <CaptureQueryClient />
      <OmsOnboardingPage />
    </>,
    { apiClient: createMockApiClient({ connections: { list }, inventory: { listLocations } }) }
  );
  return { list, listLocations };
}

describe('OmsOnboardingPage', () => {
  it('should show the error state when the first read fails', async () => {
    const list = vi.fn().mockRejectedValue(new Error('down'));
    renderWithProviders(<OmsOnboardingPage />, {
      apiClient: createMockApiClient({ connections: { list } }),
    });

    expect(await screen.findByText(COPY.errorTitle)).toBeInTheDocument();
  });

  it('should keep the page when a background refetch fails', async () => {
    const { list, listLocations } = setup();
    await waitFor(() => {
      expect(listLocations).toHaveBeenCalled();
      expect(screen.queryByText(COPY.loadingTitle)).not.toBeInTheDocument();
    });
    const callsBefore = list.mock.calls.length;
    list.mockRejectedValue(new Error('down'));
    listLocations.mockRejectedValue(new Error('down'));

    await act(async () => {
      await queryClient?.invalidateQueries();
    });

    expect(list.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(screen.queryByText(COPY.errorTitle)).not.toBeInTheDocument();
  });

  it.each([
    {
      role: 'operator',
      permissions: ['connections:read', 'shipments:read', 'shipments:write'],
      reads: true,
    },
    { role: 'viewer', permissions: ['connections:read', 'shipments:read'], reads: false },
  ] as const)(
    'should ask for the label refusals only for a role the API answers ($role)',
    async ({ role, permissions, reads }) => {
      const getRefusals = vi.fn().mockResolvedValue(null);
      renderWithProviders(<OmsOnboardingPage />, {
        apiClient: createMockApiClient({
          connections: {
            list: vi.fn().mockResolvedValue([
              {
                ...sampleConnection,
                platformType: 'openlinker',
                config: { sourcingAuthority: { enabled: true } },
              },
            ]),
          },
          inventory: {
            listLocations: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
          },
          autoDispatch: { getRefusals },
        }),
        sessionAdapter: createAuthenticatedSessionAdapter({
          id: 'user-1',
          username: role,
          email: null,
          role,
          permissions: [...permissions],
        }),
      });

      expect(await screen.findByTestId('automatic-labels-hidden')).toBeInTheDocument();
      expect(getRefusals).toHaveBeenCalledTimes(reads ? 1 : 0);
    }
  );
});
